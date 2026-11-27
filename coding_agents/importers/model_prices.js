// The cost of the model requests of a coding agent which logs only their tokens, such as Codex: the
// tokens priced by the OpenAI API prices of the model. Claude Code logs the cost of every request itself.
//
// For a session signed in with a ChatGPT plan the cost is what the same requests would have cost with
// the API, not what the plan costs.
app.importers.modelPrices = {
  // The Standard prices of the OpenAI API in USD per 1M tokens — input, cached input and output — for
  // up to 272K input tokens, from https://developers.openai.com/api/docs/pricing (November 2026), and the
  // Fast prices of the models which have them. A cache write costs 1.25 times the input of the models of
  // the GPT-6 and GPT-5.6 families (cacheWrite: 1.25) and as much as the input of the others.
  PRICES: {
    "gpt-6.2-astra": {standard: [8, 0.4, 40], fast: [16, 0.8, 80], cacheWrite: 1.25},
    "gpt-6.2-sol": {standard: [2, 0.1, 10], fast: [4, 0.2, 20], cacheWrite: 1.25},
    "gpt-6.1-sol": {standard: [2, 0.1, 10], fast: [4, 0.2, 20], cacheWrite: 1.25},
    "gpt-6.1-terra": {standard: [1, 0.05, 5], fast: [2, 0.1, 10], cacheWrite: 1.25},
    "gpt-6-astra": {standard: [10, 1, 50], fast: [20, 2, 100], cacheWrite: 1.25},
    "gpt-6-sol": {standard: [2, 0.2, 10], fast: [4, 0.4, 20], cacheWrite: 1.25},
    "gpt-6-luna": {standard: [0.1, 0.01, 0.5], fast: [0.2, 0.02, 1], cacheWrite: 1.25},
    "gpt-5.6-sol": {standard: [4, 0.4, 20], fast: [8, 0.8, 40], cacheWrite: 1.25},
    "gpt-5.6-terra": {standard: [2, 0.2, 12], fast: [4, 0.4, 24], cacheWrite: 1.25},
    "gpt-5.6-luna": {standard: [0.2, 0.02, 1.2], fast: [0.4, 0.04, 2.4], cacheWrite: 1.25},
    "gpt-5.5": {standard: [5, 0.5, 30], fast: [12.5, 1.25, 75]},
    "gpt-5.4": {standard: [2.5, 0.25, 15], fast: [5, 0.5, 30]},
    "gpt-5.4-mini": {standard: [0.75, 0.075, 4.5], fast: [1.5, 0.15, 9]},
    "gpt-5.4-nano": {standard: [0.2, 0.02, 1.25]},
    "gpt-5.3-codex": {standard: [1.75, 0.175, 14], fast: [3.5, 0.35, 28]},
    "gpt-5.2": {standard: [1.75, 0.175, 14], fast: [3.5, 0.35, 28]},
    "gpt-5.1": {standard: [1.25, 0.125, 10], fast: [2.5, 0.25, 20]},
    "gpt-5": {standard: [1.25, 0.125, 10], fast: [2.5, 0.25, 20]},
    "gpt-5-mini": {standard: [0.25, 0.025, 2], fast: [0.45, 0.045, 3.6]},
    "gpt-5-nano": {standard: [0.05, 0.005, 0.4]},
    // The automatic approval review model of a session signed in with ChatGPT, which has no API price.
    // A session signed in with an API key reviews with gpt-5.6-luna instead, so it is priced as that.
    "codex-auto-review": {standard: [0.2, 0.02, 1.2], fast: [0.4, 0.04, 2.4], cacheWrite: 1.25}
  },

  // The service tiers of the requests which are priced with the Fast prices. OpenAI renamed the
  // Priority processing to Fast mode.
  FAST_TIERS: ["fast", "priority"],

  // The models of the import whose requests have no price, with their request counts, and the prices
  // with the ones of the advanced setting. They outlive one import in a test run, so every import starts
  // with empty ones.
  unpricedRequests: {},
  pricesByModel: null,

  reset() {
    this.unpricedRequests = {};
    this.pricesByModel = null;
  },

  // The cost in USD of the tokens of one model request, or null when the model has no price.
  // `tokens` are the {input, cachedInput, cacheWrite, output} tokens, where `input` is the input which
  // was neither read from nor written to the prompt cache, and the output includes the reasoning.
  cost(model, serviceTier, tokens) {
    var prices = model && this.pricesOf(model);
    if (!prices) {
      var key = model || "(none)";
      this.unpricedRequests[key] = (this.unpricedRequests[key] || 0) + 1;
      return null;
    }
    var fast = this.FAST_TIERS.indexOf(String(serviceTier || "").toLowerCase()) >= 0 && prices.fast;
    var [input, cachedInput, output] = fast || prices.standard;
    var cacheWrite = input * (prices.cacheWrite === undefined ? 1 : prices.cacheWrite);
    var cost = ((tokens.input || 0) * input + (tokens.cachedInput || 0) * cachedInput +
      (tokens.cacheWrite || 0) * cacheWrite + (tokens.output || 0) * output) / 1000000;
    return Math.round(cost * 1000000) / 1000000;
  },

  // The prices of a model id, also of a dated snapshot of it (gpt-6-astra-2026-08-01). Another variant
  // of a priced model (gpt-5.4-pro of gpt-5.4) has prices of its own, so it is not priced as the model.
  // The model_prices advanced setting adds and replaces prices.
  pricesOf(model) {
    var prices = this.allPrices(), id = model.toLowerCase();
    var snapshot = /^(.+)-\d{4}-\d{2}-\d{2}$/.exec(id);
    return prices[id] || (snapshot && prices[snapshot[1]]) || null;
  },

  // PRICES with the prices of the model_prices advanced setting, an array of tables of the model id
  // and its input, cached_input and output prices per 1M tokens, optionally with its Fast prices
  // (fast_input, fast_cached_input and fast_output) and the cache write price as a multiple of the
  // input price (cache_write_multiplier). An entry replaces all the prices of a model of PRICES.
  // model_prices = [{model = "gpt-oss-120b", input = 0.1, cached_input = 0.01, output = 0.5}]
  allPrices() {
    if (this.pricesByModel) return this.pricesByModel;
    var prices = _.extend({}, this.PRICES);
    var setting = source.getAdvancedSetting("model_prices");
    (_.isArray(setting) ? setting : []).forEach((entry) => {
      var model = this.settingModelPrices(entry || {});
      prices[model.id] = model.prices;
    });
    this.pricesByModel = prices;
    return prices;
  },

  // The model id and the prices of one entry of the model_prices advanced setting.
  settingModelPrices(entry) {
    var events = app.importers.events, model = events.string(entry.model);
    var numbers = (keys) => keys.map((key) => events.number(entry[key]));
    var standard = numbers(["input", "cached_input", "output"]);
    if (!model || _.contains(standard, null)) {
      throw new Error(`The model_prices advanced setting needs the model, input, cached_input and output ` +
        `of every model: ${JSON.stringify(entry)}`);
    }
    var fastKeys = ["fast_input", "fast_cached_input", "fast_output"];
    var fast = numbers(fastKeys), fastGiven = fastKeys.filter((key) => _.has(entry, key)).length > 0;
    if (fastGiven && _.contains(fast, null)) {
      throw new Error(`The model_prices advanced setting needs all of fast_input, fast_cached_input and ` +
        `fast_output, or none of them: ${JSON.stringify(entry)}`);
    }
    var cacheWrite = events.number(entry.cache_write_multiplier);
    if (_.has(entry, "cache_write_multiplier") && cacheWrite === null) {
      throw new Error(`The cache_write_multiplier of the model_prices advanced setting is not a number: ` +
        `${JSON.stringify(entry)}`);
    }
    var prices = {standard: standard};
    if (fastGiven) prices.fast = fast;
    if (cacheWrite !== null) prices.cacheWrite = cacheWrite;
    return {id: model.toLowerCase(), prices: prices};
  },

  // A warning naming the models without a price after the import, so that the user can add their
  // prices with the model_prices advanced setting.
  warnUnpriced() {
    var models = Object.keys(this.unpricedRequests || {}).sort();
    if (models.length === 0) {
      source.warnings.clearOld("model_prices");
      return;
    }
    source.warnings.add("model_prices", "The cost of the model requests of these models is not known: " +
      models.map((model) => {
        var count = this.unpricedRequests[model];
        return `${model} (${count} ${count === 1 ? "request" : "requests"})`;
      }).join(", ") +
      ". Add their prices with the model_prices advanced setting.");
  }
};
