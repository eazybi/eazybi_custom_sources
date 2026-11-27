// The end of the imported events, which the next import continues from.
const IMPORTED_TO = "events_imported_to";
// The hash of the source params which select the imported events, of the import which stored the mark.
const IMPORTED_QUERY = "events_query";

const MINUTE_MS = 60 * 1000;

app.importer = {
  // The newest minutes are left for the next import: the coding agents export their events in
  // batches, and the event store ingests them with a delay.
  LAG_MINUTES: 2,

  // An incremental import reads again the last minutes of the previous one, for the events which the
  // event store ingested after it. Reading an event again replaces its row.
  OVERLAP_MINUTES: 30,

  // The events of one window are held in memory together, so that the users of their sessions are
  // learned from all of them; a longer import is read one day at a time.
  WINDOW_HOURS: 24,

  importAll() {
    // Captured before anything is fetched, so that nothing ingested while the import runs is missed.
    var importTo = new Date(Date.now() - this.LAG_MINUTES * MINUTE_MS).toISOString();
    app.importers.users.reset();
    var modelPrices = app.importers.modelPrices;
    modelPrices.reset();
    // An invalid model_prices advanced setting fails the import before any event is read.
    modelPrices.allPrices();
    app.api.checkToken();

    source.setStatusMessage("Finding the first event");
    var from = this.importFrom() || this.dayStart(app.api.firstEventTime(importTo));
    var windows = from ? this.windows(from, importTo) : [];
    windows.forEach((window, index) => {
      source.setStatusMessage(`Importing the events from ${window.from.substring(0, 16).replace("T", " ")}`,
        {percentage: index * 100 / windows.length});
      this.importWindow(window);
    });

    app.importers.dimensions.updateDuplicateNames();
    modelPrices.warnUnpriced();
    var users = app.importers.users;
    if (users.unresolvedCount > 0) {
      logger.info(`${users.unresolvedCount} events of sessions without a known user, ` +
        `after ${users.lookupCount} user lookups`);
    }

    // The incremental mark may only advance when every window was imported — the next import reads
    // the same range again and retries the failed ones.
    if (source.warnings.objectFailures().length === 0) {
      source.setMaxParam(IMPORTED_TO, importTo);
      source.setMaxParam(IMPORTED_QUERY, this.queryHash());
    }
  },

  // The start of the import: the end of the previous import with the overlap, else the Import from
  // date, else null for the start of the event store retention. The events of another Grafana, data
  // source or log selector than the previous import's are read like in the first import, as eazyBI
  // keeps the mark when a source param changes.
  importFrom() {
    var importedTo = source.isReimport() || source.getMaxParam(IMPORTED_QUERY) !== this.queryHash() ? null :
      source.getMaxParam(IMPORTED_TO);
    if (importedTo) return new Date(Date.parse(importedTo) - this.OVERLAP_MINUTES * MINUTE_MS).toISOString();
    var importFrom = app.importers.events.string(source.getExtraOption("import_from"));
    if (!importFrom) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(importFrom) || isNaN(Date.parse(`${importFrom}T00:00:00Z`))) {
      throw new Error(`The Import from date "${importFrom}" is not a date as YYYY-MM-DD`);
    }
    return `${importFrom}T00:00:00.000Z`;
  },

  // The hash of the source params which select the imported events. A max param may be at most 1000
  // characters, and a log selector may be longer.
  queryHash() {
    var text = ["grafana_url", "datasource_uid"].map((key) => String(source.getSourceParam(key) || "").trim()).
      concat([app.api.logSelector()]).join("\n");
    var hash = 0;
    for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
    return (hash >>> 0).toString(16);
  },

  // The start of the UTC day of a timestamp, or null. The first import without an Import from date
  // starts at the day of the oldest event, so that the warning key of a failed window stays the same
  // when the retention of the event store deletes the older events of that day.
  dayStart(timestamp) {
    return timestamp ? `${timestamp.substring(0, 10)}T00:00:00.000Z` : null;
  },

  // The windows of at most WINDOW_HOURS from `from` to `to`, each ending where the next one starts.
  windows(from, to) {
    var windows = [], toMs = Date.parse(to);
    for (let startMs = Date.parse(from); startMs < toMs; startMs += this.WINDOW_HOURS * 60 * MINUTE_MS) {
      let endMs = Math.min(startMs + this.WINDOW_HOURS * 60 * MINUTE_MS, toMs);
      windows.push({from: new Date(startMs).toISOString(), to: new Date(endMs).toISOString()});
    }
    return windows;
  },

  // A window which fails is reported under the key of its start, and the import continues with the
  // next one; the incremental mark stays, so the next import reads the failed window again.
  importWindow(window) {
    var warningKey = `events/${window.from.substring(0, 13)}`;
    try {
      logger.startImport("events", `${window.from} - ${window.to}`);
      var events = app.importers.events.fetch(window.from, window.to);
      app.importers.users.resolve(events, window.to);
      var count = app.importers.facts.importAll(events);
      logger.finishImport("events", count);
      source.warnings.clearOld(warningKey);
    } catch (error) {
      // A canceled import raises the same way a failed request does — reported as a failure of this
      // window, it would be reported for every window after it as well.
      source.checkCanceling();
      source.warnings.addObjectFailure(warningKey,
        `Import of the events from ${window.from} to ${window.to} failed: ${error.message}`);
    }
  }
};
