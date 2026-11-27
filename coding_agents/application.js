app.defineApplication({
  key: "coding_agents",
  name: "Coding Agents",
  description: "Imports the OpenTelemetry events of Claude Code and Codex — sessions, prompts, API requests " +
               "with their tokens and cost, and tool calls — from Grafana Loki",
  version: "1.0.0",
  author: "eazyBI",
  license: "MIT",
  // One source application per Grafana or Loki data source, all of them feeding the same cube.
  multiplePerAccount: true,
  incrementalImport: true,

  sourceParams: [
    {key: "grafana_url", type: "text", label: "Grafana URL", required: true, url: true,
     hint: "The address of Grafana, for example https://grafana.example.com or https://<stack>.grafana.net."},
    {key: "api_token", type: "secret", label: "Grafana service account token", required: true,
     hint: "A token of a Grafana service account with the Viewer role, from Administration > Users and " +
           "access > Service accounts."},
    {key: "datasource_uid", type: "text", label: "Loki data source UID", required: true,
     hint: "The UID at the end of the address of the Loki data source settings page in Grafana: " +
           "/connections/datasources/edit/<UID>."},
    {key: "log_selector", type: "text", label: "Log selector", required: true,
     default: "{service_name=~\"claude-code.*|codex.*\"}",
     hint: "The LogQL stream selector of the coding agent events, optionally followed by line or label " +
           "filters, for example {service_name=~\"claude-code.*|codex.*\"} | user_email!~\".+@contractor.example.com\"."}
  ],

  auth: {type: "header", headerValue: "Bearer {{params.api_token}}"},

  sourceSelection: {
    display: "Grafana {{source_params.grafana_url}}\nLoki data source {{source_params.datasource_uid}}" +
      "\nLog selector {{source_params.log_selector}}"
  },

  extraOptions: [
    {key: "import_from", type: "text", label: "Import from", clearsMax: true,
     hint: "The first day (YYYY-MM-DD, UTC) whose events the import reads. Empty imports every event " +
           "Loki still retains."}
  ]
});
