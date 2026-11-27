# Changelog

All notable changes of the Coding Agents source application type are documented in this file, in the
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format and by
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-11-27

### Added

- The Coding Agents source application, which imports the Claude Code OpenTelemetry events from
  Grafana Loki through the Loki data source of Grafana, with a Grafana service account token, the
  data source UID and a LogQL log selector.
- The model API requests, failed and refused requests with their tokens, cost and duration; the tool
  calls and rejected tool calls; the user prompts and assistant responses; the subagent runs, the
  context compactions and the skill activations.
- The users of the events which name no email, learned from the other events of their session, of
  their account or of their Claude Code installation, or looked up in Loki, at most 200 times for
  each imported day. A failed lookup is reported as a warning and does not fail the import of the
  day. A session signed in with an API key is counted for the user of its Claude Code installation.
- The Repository dimension of the git repository of every event, from the vcs.* attributes which
  Claude Code logs with OTEL_METRICS_INCLUDE_REPOSITORY.
- Incremental imports, which read the events since the previous import with a 30 minute overlap,
  and all the events again after the Grafana URL, the data source UID or the log selector changed,
  the Import from option of the first import, and the query_limit advanced setting.
- The sample reports and the Coding agents usage dashboard.
- The Codex events: the completed and failed model responses with their tokens, the tool calls and
  rejected tool calls, and the user prompts, of the Codex CLI, VS Code extension and codex exec, with
  the default log selector {service_name=~"claude-code.*|codex.*"}.
- The cost of the Codex model requests, computed from their tokens with the OpenAI API prices of the
  GPT models and of the codex-auto-review model priced as gpt-5.6-luna, the model_prices advanced
  setting for the standard and Fast prices and the cache write multiplier of other models, and a
  warning naming the models without a price.
- The Reasoning tokens measure of the Codex model requests, and the GPT model families.
- Generated sample data in `test/sample_data.js` — about five months of the Claude Code and Codex
  events of an invented team of ten developers — which imports with
  `eazybi custom-source-apps import-sample-data` and shows the sample reports without Grafana Loki.
- The eazyBI Marketplace description in `MARKETPLACE.md` with the screenshots of the sample reports
  in `assets/`.
- The example setup of a server which collects the coding agent events with Loki, Grafana and Caddy in
  Docker Compose, in `doc/grafana_loki_setup.md`.
