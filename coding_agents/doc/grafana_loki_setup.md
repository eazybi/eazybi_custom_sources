# Grafana and Loki setup for the coding agent events

This page describes an example server which collects the OpenTelemetry events of Claude Code and Codex in
[Grafana Loki](https://grafana.com/oss/loki/), and lets the Coding Agents source application of eazyBI read them
through [Grafana](https://grafana.com/oss/grafana/). Use it when you do not have Loki yet. When you already
have Loki 3 and Grafana, or Grafana Cloud, you need only the parts that it lacks — see
[Variations](#variations).

The setup runs on one Linux host with Docker Compose. It is sized for a team of up to a few hundred developers:
Loki stores the events of a developer in a few MB a day.

## How it works

```mermaid
flowchart LR
  agents["Claude Code and Codex<br>on the developer machines"] -- "OTLP/HTTP with an ingest token" --> caddy
  eazybi["eazyBI"] -- "Grafana service account token" --> caddy
  people["People"] -- "Grafana sign-in" --> caddy
  subgraph host["Docker host"]
    caddy["Caddy<br>ports 80 and 443"]
    loki["Loki"]
    grafana["Grafana"]
    caddy -- "/v1/logs" --> loki
    caddy --> grafana
    grafana -- "data source proxy" --> loki
  end
```

- **Caddy** terminates TLS with automatic Let's Encrypt certificates and serves two host names:
  - the **OTLP host** (`otel.example.com`) receives the events. It checks the ingest token of each coding agent,
    forwards `/v1/logs` to the OTLP endpoint of Loki, and answers the metrics and traces with an empty success
    response, because the import reads only the log events.
  - the **Grafana host** (`grafana.example.com`) serves Grafana. Through the Grafana data source proxy it allows
    only `GET` requests of the Loki query API, which is what eazyBI calls.
- **Loki** stores the events. It has no authentication of its own, so it is never published outside the Docker
  network. It keeps the resource attribute `service.name` as the label `service_name` and the event attributes
  as structured metadata, with the dots of their names replaced by underscores (`user.email` is `user_email`),
  and drops the prompt, response and tool content attributes.
- **Grafana** gives people a user interface to explore the events and gives eazyBI a service account token to
  read them.

| Credential | Allows | Used by |
|---|---|---|
| Ingest token, one for each coding agent | sending log events to Loki, nothing else | Claude Code, Codex |
| Grafana service account token (`glsa_…`), Viewer role | querying Loki through the data source proxy | the Coding Agents source application |
| Grafana user | the Grafana user interface | people |

A leaked ingest token lets someone send fake events, but not read them. A token for each agent lets you replace
one without touching the other.

## Before you start

- A Linux host with Docker Engine and the Docker Compose plugin, 2 CPUs, 4 GB of memory and a disk of
  20 GB or more for the events, for example a small cloud VM.
- Two DNS names which point to the public address of the host, for example `otel.example.com` and
  `grafana.example.com`. The developer machines have to reach the OTLP host, and eazyBI has to reach the Grafana
  host — for eazyBI Cloud that is a public address.
- The ports 80 and 443 of the host open to the internet: Let's Encrypt validates the certificates on port 80.
  No other port is needed.

## Files

Create a directory on the host with these five files:

```
coding-agents-telemetry/
├── .env
├── compose.yaml
├── Caddyfile
├── loki.yaml
└── grafana-datasources.yaml
```

### .env

The host names and the secrets. Generate each token and the password with `openssl rand -hex 32`. A token holds
letters and digits only, and every token has to be set: Caddy would accept the header `Bearer ` with an empty
token. Keep the file readable by its owner only (`chmod 600 .env`).

```sh
OTLP_HOST=otel.example.com
GRAFANA_HOST=grafana.example.com
GRAFANA_ADMIN_PASSWORD=<openssl rand -hex 32>
CLAUDE_CODE_TOKEN=<openssl rand -hex 32>
CODEX_TOKEN=<openssl rand -hex 32>
```

### compose.yaml

Pin the image versions and upgrade them on purpose. The versions below were the newest on 2026-11-19.

```yaml
services:
  loki:
    image: grafana/loki:3.7.10
    command: -config.file=/etc/loki/loki.yaml
    volumes:
      - ./loki.yaml:/etc/loki/loki.yaml:ro
      - loki-data:/loki
    restart: unless-stopped

  grafana:
    image: grafana/grafana:13.3.1
    environment:
      GF_SERVER_ROOT_URL: https://${GRAFANA_HOST}
      GF_SECURITY_ADMIN_PASSWORD: ${GRAFANA_ADMIN_PASSWORD}
      GF_SECURITY_COOKIE_SECURE: "true"
      GF_USERS_ALLOW_SIGN_UP: "false"
      GF_AUTH_ANONYMOUS_ENABLED: "false"
      # No HTTP basic auth of the API: people sign in with the login form, eazyBI uses a service account token.
      GF_AUTH_BASIC_ENABLED: "false"
      GF_ANALYTICS_REPORTING_ENABLED: "false"
      GF_ANALYTICS_CHECK_FOR_UPDATES: "false"
    volumes:
      - ./grafana-datasources.yaml:/etc/grafana/provisioning/datasources/loki.yaml:ro
      - grafana-data:/var/lib/grafana
    depends_on:
      - loki
    restart: unless-stopped

  caddy:
    image: caddy:2.11.9
    ports:
      - "80:80"
      - "443:443"
    environment:
      OTLP_HOST: ${OTLP_HOST}
      GRAFANA_HOST: ${GRAFANA_HOST}
      CLAUDE_CODE_TOKEN: ${CLAUDE_CODE_TOKEN}
      CODEX_TOKEN: ${CODEX_TOKEN}
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config
    depends_on:
      - loki
      - grafana
    restart: unless-stopped

volumes:
  loki-data:
  grafana-data:
  caddy-data:
  caddy-config:
```

Only Caddy publishes ports. Loki and Grafana are reachable in the Docker network of the project only.

### Caddyfile

```
{$OTLP_HOST} {
	request_body {
		max_size 10MB
	}

	# The ingest token of each coding agent. The values of one header field are alternatives.
	@authorized {
		header Authorization "Bearer {$CLAUDE_CODE_TOKEN}"
		header Authorization "Bearer {$CODEX_TOKEN}"
	}
	@ignored_json {
		path /v1/metrics /v1/traces
		header Content-Type application/json*
	}
	@ignored path /v1/metrics /v1/traces

	handle @authorized {
		handle /v1/logs {
			rewrite * /otlp/v1/logs
			reverse_proxy loki:3100
		}
		# An empty protobuf message is a valid OTLP export response. OTLP/JSON clients expect an empty object.
		handle @ignored_json {
			header Content-Type application/json
			respond "{}" 200
		}
		handle @ignored {
			header Content-Type application/x-protobuf
			respond 200
		}
		handle {
			respond 404
		}
	}
	handle {
		respond 401
	}
}

{$GRAFANA_HOST} {
	# The Loki query API which eazyBI calls through the data source proxy of Grafana.
	@loki_read {
		method GET
		path_regexp ^/api/datasources/proxy/uid/loki/loki/api/v1/(query_range|query|labels)$
	}
	handle @loki_read {
		reverse_proxy grafana:3000
	}
	# The data source proxy forwards any path to Loki, also its push and delete API.
	handle /api/datasources/proxy/* {
		respond 403
	}
	handle {
		reverse_proxy grafana:3000
	}
}
```

The Explore page of Grafana queries Loki through `/api/ds/query`, so the proxy rule does not limit the people who
use Grafana.

### loki.yaml

Loki runs as a single binary and stores the chunks and the index on the `loki-data` volume. The compactor deletes
the events after the retention period, 90 days here (`2160h`). The Loki store only buffers the events between two
imports — eazyBI keeps them after an import — but a full reimport of the source application reads only the events
which Loki still has, so keep them as long as you may want to reimport.

```yaml
auth_enabled: false

server:
  http_listen_port: 3100

common:
  instance_addr: 127.0.0.1
  path_prefix: /loki
  replication_factor: 1
  ring:
    kvstore:
      store: inmemory
  storage:
    filesystem:
      chunks_directory: /loki/chunks
      rules_directory: /loki/rules

schema_config:
  configs:
    - from: 2026-01-01
      store: tsdb
      object_store: filesystem
      schema: v13
      index:
        prefix: index_
        period: 24h

compactor:
  working_directory: /loki/compactor
  retention_enabled: true
  delete_request_store: filesystem

limits_config:
  retention_period: 2160h
  allow_structured_metadata: true
  # The most lines of one query. The import reads 5000 lines with one query; lower its query_limit advanced
  # setting when you lower this.
  max_entries_limit_per_query: 5000
  ingestion_rate_mb: 4
  ingestion_burst_size_mb: 8
  otlp_config:
    log_attributes:
      # Loki does not store the content of the prompts, the responses and the tool calls, even when a coding
      # agent sends it. Loki accepts either attributes or regex in one entry, so they are two entries.
      - action: drop
        # Claude Code sends these with its OTEL_LOG_USER_PROMPTS, OTEL_LOG_ASSISTANT_RESPONSES and
        # OTEL_LOG_TOOL_DETAILS settings and its raw API body events. Codex sends prompt on codex.user_prompt, and
        # always sends the tool arguments (shell commands, patches with the changed code) and up to 2 KB of the
        # tool output on codex.tool_result.
        attributes:
          - prompt
          - prompt_text
          - response
          - tool_input
          - tool_parameters
          - body
          - arguments
          - output
      - action: drop
        regex: gen_ai\.(input|output)\.messages|gen_ai\.system_instructions

analytics:
  reporting_enabled: false
```

The drop rule also drops `tool_parameters`, which holds the MCP server and tool names of the Claude Code MCP tool
calls next to the Bash commands. Without it all MCP tool calls are the one `mcp_tool` member of the Tool
dimension. Remove `tool_parameters` from the rule when you want the MCP tool names and accept that Loki stores the
Bash commands and the tool input of Claude Code with `OTEL_LOG_TOOL_DETAILS=1`.

### grafana-datasources.yaml

The Loki data source with the fixed UID `loki`, which is part of the API path that eazyBI calls and which you enter
as the **Loki data source UID** of the source application.

```yaml
apiVersion: 1
datasources:
  - name: Loki
    uid: loki
    type: loki
    access: proxy
    url: http://loki:3100
    isDefault: true
```

## Start

```sh
docker compose up -d
docker compose logs -f caddy
```

Caddy logs `certificate obtained successfully` for both host names within a minute. Loki answers the events with
`503` for about half a minute after it starts, until its ingester is ready. Then sign in to
`https://grafana.example.com` as the user `admin` with `GRAFANA_ADMIN_PASSWORD`.

In Grafana, create the service account and its token for eazyBI as the README describes in
[Getting the Grafana service account token](../README.md#getting-the-grafana-service-account-token). Then add the
Coding Agents source application in eazyBI with the Grafana URL `https://grafana.example.com`, the token, and the
Loki data source UID `loki`.

## Configure the coding agents

Send the events to the OTLP host with the token of the agent. Use `https://` in the endpoint: Caddy redirects plain
HTTP to HTTPS, and an agent which sent its token over plain HTTP has exposed it.

Claude Code, in the [managed settings](https://code.claude.com/docs/en/settings) of your organization, so that
every developer sends the events and nobody can turn them off:

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_METRICS_EXPORTER": "none",
    "OTEL_TRACES_EXPORTER": "none",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://otel.example.com",
    "OTEL_EXPORTER_OTLP_HEADERS": "Authorization=Bearer <CLAUDE_CODE_TOKEN>",
    "OTEL_LOG_USER_PROMPTS": "0",
    "OTEL_LOG_ASSISTANT_RESPONSES": "0",
    "OTEL_LOG_TOOL_DETAILS": "0",
    "OTEL_METRICS_INCLUDE_REPOSITORY": "true"
  }
}
```

Claude Code adds `/v1/logs` to the endpoint itself. Despite its name, `OTEL_METRICS_INCLUDE_REPOSITORY` adds the git
repository to the events too, for the Repository dimension. The managed settings take precedence over the
environment variables and the settings of a developer, so a developer can not send the events elsewhere — test a
change of the endpoint in the managed settings, not with environment variables.

Codex, in `~/.codex/config.toml` of every developer, which the Codex CLI and the VS Code extension read. Codex
ignores the `[otel]` table in the `.codex/config.toml` of a project, and an organization can enforce it with the
`[otel]` table of the Codex `requirements.toml`.

```toml
[otel]
environment = "production"
log_user_prompt = false
log_agent_responses = false

[otel.exporter.otlp-http]
endpoint = "https://otel.example.com/v1/logs"
protocol = "binary"

[otel.exporter.otlp-http.headers]
Authorization = "Bearer <CODEX_TOKEN>"
```

Unlike Claude Code, the Codex endpoint is the full address of the logs, with `/v1/logs`.

The README describes what else these settings change, in
[Collecting the events in Loki](../README.md#collecting-the-events-in-loki).

## Check the setup

Run these from any machine, with the values of `.env`:

```sh
otlp=https://otel.example.com
grafana=https://grafana.example.com

# 401: no ingest token
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$otlp/v1/logs"

# 204: an event with the token
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$otlp/v1/logs" \
  -H "Authorization: Bearer $CLAUDE_CODE_TOKEN" -H 'Content-Type: application/json' \
  -d '{"resourceLogs":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"claude-code"}}]},
       "scopeLogs":[{"logRecords":[{"timeUnixNano":"'"$(date +%s)"'000000000","body":{"stringValue":"claude_code.setup_check"},
       "attributes":[{"key":"event.name","value":{"stringValue":"setup_check"}},
                     {"key":"prompt","value":{"stringValue":"dropped by Loki"}}]}]}]}]}'

# {} 200: metrics are answered and ignored
curl -s -w ' %{http_code}\n' -X POST "$otlp/v1/metrics" \
  -H "Authorization: Bearer $CLAUDE_CODE_TOKEN" -H 'Content-Type: application/json' -d '{}'

# 404: no other path of Loki is reachable on the OTLP host
curl -s -o /dev/null -w '%{http_code}\n' "$otlp/loki/api/v1/labels" -H "Authorization: Bearer $CLAUDE_CODE_TOKEN"

# The event, with event_name but without prompt, read the way eazyBI reads it
curl -s -G "$grafana/api/datasources/proxy/uid/loki/loki/api/v1/query_range" \
  -H "Authorization: Bearer <Grafana service account token>" \
  --data-urlencode 'query={service_name="claude-code"} | event_name="setup_check"' \
  --data-urlencode "start=$(( $(date +%s) - 3600 ))000000000"

# 403: the push API of Loki is not reachable through Grafana
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  "$grafana/api/datasources/proxy/uid/loki/loki/api/v1/push" -H "Authorization: Bearer <Grafana service account token>"
```

Then start a Claude Code or Codex session and look for its events in Grafana **Explore** with the Loki data source
and the query `{service_name=~"claude-code.*|codex.*"}`. Claude Code sends its events in batches within a few
seconds. A Claude Code `api_request` line has `user_email`, `session_id`, `model` and `cost_usd`.

## Operations

- **Logs**: `docker compose logs loki grafana caddy`.
- **Rotate an ingest token**: add the new token as another `header` line of the `@authorized` matcher, for example
  `header Authorization "Bearer {$CLAUDE_CODE_TOKEN_NEW}"`, with its variable in `.env` and in `compose.yaml`, and run
  `docker compose up -d`. Configure the agents with the new token, then remove the old one the same way. An agent
  whose token Caddy no longer accepts loses its events until it gets the new one.
- **Rotate the Grafana service account token**: add a new token to the same service account before the old one
  expires, enter it in the source application, then delete the old token.
- **Upgrade**: change the image versions in `compose.yaml` and run `docker compose pull && docker compose up -d`.
  Read the release notes of Loki and Grafana first; a Loki upgrade may need a change of `loki.yaml`. The agents can
  lose the events which they send while Caddy or Loki restarts.
- **Back up**: the `loki-data` volume holds the events which eazyBI has not imported yet, and the `grafana-data`
  volume holds the users and the service accounts. Snapshot the disk of the host, or back up the volumes, daily.
- **Disk**: watch the free space of the disk. When it runs out, Loki refuses new events. Shorten the
  `retention_period` or grow the disk.

## Variations

- **Object storage**: to keep the events in a bucket instead of the disk, replace `filesystem` in `loki.yaml` with
  `s3`, `gcs` or `azure` in `common.storage`, `schema_config` and `delete_request_store`, as the
  [Loki storage documentation](https://grafana.com/docs/loki/latest/configure/storage/) describes. Keep the
  `loki-data` volume for the write-ahead log and the compactor.
- **Behind a load balancer or a reverse proxy which terminates TLS**: use `http://otel.example.com` and
  `http://grafana.example.com` as the site addresses in the `Caddyfile`, so that Caddy requests no certificates,
  and publish only port 80 to the load balancer.
- **Single sign-on for people**: configure the [authentication](https://grafana.com/docs/grafana/latest/setup-grafana/configure-access/configure-authentication/)
  of Grafana with your identity provider (Google, Microsoft Entra ID, Okta, GitHub or generic OAuth) with its
  `GF_AUTH_*` environment variables, and then turn off the login form with `GF_AUTH_DISABLE_LOGIN_FORM=true`. The
  service account token of eazyBI does not depend on it.
- **An existing Loki and Grafana**: Loki needs version 3.0 or later with `allow_structured_metadata: true` and its
  OTLP endpoint `/otlp/v1/logs` reachable by the agents with some authentication in front of it, for example the
  OTLP host of the `Caddyfile` above. Add the `otlp_config` drop rule of `loki.yaml`. In Grafana, create the service
  account and use the UID of your Loki data source. Restrict the data source proxy as the Grafana host of the
  `Caddyfile` does, when your reverse proxy allows it.
- **Grafana Cloud**: send the events to the OTLP endpoint of your Grafana Cloud stack with the instance ID and an
  access policy token with the `logs:write` scope, as the
  [Grafana Cloud OTLP documentation](https://grafana.com/docs/grafana-cloud/send-data/otlp/send-data-otlp/)
  describes. Grafana Cloud manages the Loki configuration, so turn off the content in the agent settings as above,
  and remove the Codex tool `arguments` and `output` with an
  [OpenTelemetry Collector](https://opentelemetry.io/docs/collector/) or
  [Grafana Alloy](https://grafana.com/docs/alloy/latest/) between the agents and Grafana Cloud, if you do not want
  Grafana Cloud to store them. In the source application, use the UID of the Loki data source of your stack, from
  the address of its settings page in **Connections > Data sources**.
