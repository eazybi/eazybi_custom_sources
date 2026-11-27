// The names of the coding agents, clients and query sources, which the events name by their keys.
app.importers.mapping = {
  // The event name prefix of each coding agent: "claude_code.api_request" is an API request event of
  // Claude Code, "codex.sse_event" an event of Codex.
  AGENTS: {
    claude_code: "Claude Code",
    codex: "Codex"
  },

  // The client of a coding agent: the OpenTelemetry service.name of Claude Code, the originator of
  // Codex, whose CLI and VS Code extension have the same service name (codex-app-server). A client which
  // is not listed is named by its key.
  CLIENTS: {
    "claude-code": "Claude Code CLI",
    "claude-code-desktop": "Claude Code Desktop",
    "codex-tui": "Codex CLI",
    "codex_exec": "Codex Exec",
    "codex_vscode": "Codex VS Code"
  },

  // The model families of each model vendor, named with the vendor name ("Claude Opus"): a model id
  // belongs to the first family whose name it contains.
  MODEL_FAMILIES: {Claude: ["Opus", "Sonnet", "Haiku", "Fable"]},

  // The families of the GPT models, by a word of their id: gpt-6-astra is GPT Astra, gpt-5.4-mini is
  // GPT Mini. A GPT model of none of them, such as gpt-5.5, is of the GPT family.
  GPT_FAMILIES: ["Astra", "Sol", "Terra", "Luna", "Pro", "Mini", "Nano", "Codex"],

  // The query source of the main conversation thread is "repl_main_thread", optionally with the
  // output style ("repl_main_thread:outputStyle:Concise"), or "sdk" for the Agent SDK sessions of the
  // Desktop app. A subagent query source is "agent:builtin:Explore" or "agent:custom". Everything
  // else — titles, prompt suggestions, summaries, compaction — is an auxiliary request.
  querySourceCategory(querySource) {
    if (!querySource) return "(none)";
    if (querySource === "sdk" || /^repl_main_thread(:|$)/.test(querySource)) return "Main thread";
    if (/^agent:/.test(querySource) || querySource === "agent_summary") return "Subagent";
    return "Auxiliary";
  },

  modelFamily(model) {
    var id = model.toLowerCase();
    if (/^gpt-/.test(id)) {
      var words = id.split("-");
      var family = _.find(this.GPT_FAMILIES, (name) => words.indexOf(name.toLowerCase()) >= 0);
      return family ? `GPT ${family}` : "GPT";
    }
    for (let vendor of Object.keys(this.MODEL_FAMILIES)) {
      for (let family of this.MODEL_FAMILIES[vendor]) {
        if (id.indexOf(family.toLowerCase()) >= 0) return `${vendor} ${family}`;
      }
    }
    return "Other";
  },

  // "claude-opus-5-5[1m]" is the 1M token context window variant of claude-opus-5-5.
  modelName(model) {
    return model.replace(/\[1m\]$/i, " (1M context)");
  }
};
