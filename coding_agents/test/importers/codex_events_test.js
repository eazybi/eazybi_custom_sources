// The rows of the Codex events.
describe("app.importers.codexEvents.toolResultRow", () => {
  function toolResult(attributes) {
    return {name: "tool_result", attributes: _.extend({success: "true", duration_ms: "120"}, attributes)};
  }

  test("leaves out the exec call of a code mode script, whose called tool is a row of its own", () => {
    expect(app.importers.codexEvents.toolResultRow(toolResult({tool_name: "exec", mcp_server: ""}), {})).
      toBeNull();
  });

  test("imports an MCP tool named exec", () => {
    var row = app.importers.codexEvents.toolResultRow(toolResult({tool_name: "exec", mcp_server: "sandbox"}), {});

    expect(row).toMatchObject({tool_calls: 1, tool_calls_succeeded: 1, tool_duration_seconds: 0.12});
  });
});

describe("app.importers.codexEvents.responseRow", () => {
  beforeEach(() => app.importers.modelPrices.reset());

  test("prices the tokens with the model_prices advanced setting", () => {
    mock.advancedSettings({model_prices: [{model: "gpt-6-astra", input: 2, cached_input: 0.2, output: 20}]});
    var event = {name: "sse_event", attributes: {event_kind: "response.completed", model: "gpt-6-astra",
      input_token_count: "1000000", cached_token_count: "0", output_token_count: "1000000",
      usage_estimated_usd: "99"}};

    expect(app.importers.codexEvents.responseRow(event, {}).cost_usd).toBe(22);
  });
});
