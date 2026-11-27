// The cost of the tokens of a model request, by the price table and the model_prices advanced setting.
describe("app.importers.modelPrices.cost", () => {
  var prices = app.importers.modelPrices;

  beforeEach(() => prices.reset());

  // 1000 input, 2000 cached input, 400 cache write and 100 output tokens of gpt-6-astra at $10, $1, $12.5
  // and $50 per 1M tokens.
  test("prices the input, the cached input, the cache write and the output tokens", () => {
    expect(prices.cost("gpt-6-astra", null, {input: 1000, cachedInput: 2000, cacheWrite: 400, output: 100})).
      toBeCloseTo((10000 + 2000 + 5000 + 5000) / 1000000, 9);
  });

  test("prices a cache write as the input of a model without a cache write price", () => {
    expect(prices.cost("gpt-5.5", null, {input: 0, cachedInput: 0, cacheWrite: 1000, output: 0})).
      toBeCloseTo(0.005, 9);
  });

  test("prices the Fast and Priority service tiers with the Fast prices", () => {
    var tokens = {input: 1000000, cachedInput: 0, cacheWrite: 0, output: 0};
    expect([prices.cost("gpt-6-astra", "priority", tokens), prices.cost("gpt-6-astra", "fast", tokens),
            prices.cost("gpt-6-astra", "default", tokens)]).toEqual([20, 20, 10]);
    expect(prices.cost("gpt-5.4-nano", "priority", tokens)).toBe(0.2);
  });

  test("prices a dated snapshot by the model it starts with", () => {
    var tokens = {input: 1000000, cachedInput: 0, cacheWrite: 0, output: 0};
    expect(prices.cost("gpt-5-mini-2026-08-07", null, tokens)).toBe(0.25);
    expect(prices.cost("GPT-6-Luna", null, tokens)).toBe(0.1);
  });

  test("prices the auto-review model of Codex as gpt-5.6-luna", () => {
    var tokens = {input: 1000000, cachedInput: 1000000, cacheWrite: 1000000, output: 1000000};
    expect(prices.cost("codex-auto-review", null, tokens)).toBe(prices.cost("gpt-5.6-luna", null, tokens));
    expect(prices.cost("codex-auto-review", null, tokens)).toBeCloseTo(0.2 + 0.02 + 0.25 + 1.2, 9);
  });

  test("has no price for another variant of a priced model", () => {
    var tokens = {input: 1000000, cachedInput: 0, cacheWrite: 0, output: 0};
    expect([prices.cost("gpt-5.4-pro", null, tokens), prices.cost("gpt-5.1-codex-mini-2026-08-07", null, tokens)]).
      toEqual([null, null]);
    expect(prices.unpricedRequests).toEqual({"gpt-5.4-pro": 1, "gpt-5.1-codex-mini-2026-08-07": 1});
  });

  test("has no price for an unknown model, and counts its requests", () => {
    var tokens = {input: 10, cachedInput: 0, cacheWrite: 0, output: 0};
    expect([prices.cost("gpt-5.6", null, tokens), prices.cost("gpt-oss-120b", null, tokens),
            prices.cost("gpt-oss-120b", null, tokens), prices.cost(null, null, tokens)]).
      toEqual([null, null, null, null]);
    expect(prices.unpricedRequests).toEqual({"gpt-5.6": 1, "gpt-oss-120b": 2, "(none)": 1});
  });

  test("adds and replaces the prices of the model_prices advanced setting", () => {
    mock.advancedSettings({model_prices: [{model: "GPT-OSS-120B", input: 1, cached_input: 0.1, output: 10},
                                          {model: "gpt-6-astra", input: "2", cached_input: "0.2", output: "20"}]});
    var tokens = {input: 1000000, cachedInput: 0, cacheWrite: 0, output: 1000000};

    expect([prices.cost("gpt-oss-120b", null, tokens), prices.cost("gpt-6-astra", null, tokens)]).
      toEqual([11, 22]);
  });

  test("replaces all the prices of a model, without the Fast and cache write prices it does not name", () => {
    mock.advancedSettings({model_prices: [{model: "gpt-6-astra", input: 2, cached_input: 0.2, output: 20}]});

    expect([prices.cost("gpt-6-astra", "priority", {input: 1000000, cachedInput: 0, cacheWrite: 0, output: 0}),
            prices.cost("gpt-6-astra", null, {input: 0, cachedInput: 0, cacheWrite: 1000000, output: 0})]).
      toEqual([2, 2]);
  });

  test("prices the cache writes as free with a cache write multiplier of 0", () => {
    mock.advancedSettings({model_prices: [{model: "gpt-6-astra", input: 2, cached_input: 0.2, output: 20,
                                           cache_write_multiplier: 0}]});

    expect(prices.cost("gpt-6-astra", null, {input: 1000000, cachedInput: 0, cacheWrite: 1000000, output: 0})).
      toBe(2);
  });

  test("adds the Fast prices and the cache write multiplier of the model_prices advanced setting", () => {
    mock.advancedSettings({model_prices: [{model: "gpt-oss-120b", input: 1, cached_input: 0.1, output: 10,
      fast_input: 2, fast_cached_input: "0.2", fast_output: 20, cache_write_multiplier: "1.5"}]});
    var tokens = {input: 1000000, cachedInput: 1000000, cacheWrite: 1000000, output: 1000000};

    expect([prices.cost("gpt-oss-120b", null, tokens), prices.cost("gpt-oss-120b", "priority", tokens)]).
      toEqual([1 + 0.1 + 1.5 + 10, 2 + 0.2 + 3 + 20]);
  });

  test("fails on a model with only some of its Fast prices", () => {
    mock.advancedSettings({model_prices: [{model: "gpt-oss-120b", input: 1, cached_input: 0.1, output: 10,
      fast_input: 2}]});

    expect(() => prices.cost("gpt-oss-120b", null, {input: 1, cachedInput: 0, cacheWrite: 0, output: 0})).
      toThrow("needs all of fast_input, fast_cached_input and fast_output, or none of them");
  });

  test("fails on a cache write multiplier which is not a number", () => {
    mock.advancedSettings({model_prices: [{model: "gpt-oss-120b", input: 1, cached_input: 0.1, output: 10,
      cache_write_multiplier: "more"}]});

    expect(() => prices.cost("gpt-oss-120b", null, {input: 1, cachedInput: 0, cacheWrite: 0, output: 0})).
      toThrow("The cache_write_multiplier of the model_prices advanced setting is not a number");
  });
});

describe("app.importers.modelPrices.warnUnpriced", () => {
  var prices = app.importers.modelPrices;

  beforeEach(() => {
    prices.reset();
    importRun.prepare();
  });

  test("warns about the models without a price, with their request counts", () => {
    var tokens = {input: 10, cachedInput: 0, cacheWrite: 0, output: 0};
    ["gpt-oss-120b", "gpt-5.6", "gpt-oss-120b", "gpt-6-astra"].forEach((model) => prices.cost(model, null, tokens));

    prices.warnUnpriced();

    expect(importRun.warnings()).toEqual([{key: "model_prices", message:
      "The cost of the model requests of these models is not known: gpt-5.6 (1 request), " +
      "gpt-oss-120b (2 requests). Add their prices with the model_prices advanced setting."}]);
  });

  test("does not warn when every model has a price", () => {
    prices.cost("gpt-6-astra", null, {input: 10, cachedInput: 0, cacheWrite: 0, output: 0});

    prices.warnUnpriced();

    expect(importRun.warnings()).toEqual([]);
  });
});

describe("app.importers.mapping.modelFamily", () => {
  test("names the GPT families by a word of the model id", () => {
    var mapping = app.importers.mapping;
    expect(["gpt-6-astra", "gpt-6.1-terra", "gpt-5.4-mini", "gpt-5.3-codex", "gpt-5.5", "codex-auto-review",
            "claude-opus-5-5"].map((model) => mapping.modelFamily(model))).
      toEqual(["GPT Astra", "GPT Terra", "GPT Mini", "GPT Codex", "GPT", "Other", "Claude Opus"]);
  });
});
