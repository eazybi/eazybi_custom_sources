// The user of every event. Nearly every Claude Code event names its user by the email and the
// account uuid of the Claude account, and its session. The importer learns from every event which
// user a session, an account and a Claude Code installation belong to, for the whole import, and
// counts an event which names no email for the user of its session, of its account or of its
// installation.
//
// A session without a Claude account — Claude Code signed in with an API key — names no user at all,
// only the anonymous id of the Claude Code installation (user_id). It is counted for the one user
// whom the other events of the same installation name. The import windows are written one by one, so
// the windows imported before an installation names a second user keep the first one; finding the
// installations of two users first would need a second pass over all the events of a full import.
app.importers.users = {
  // The most user lookups one import window requests from Loki, for the sessions and installations
  // whose user no event of the import names.
  LOOKUP_LIMIT: 200,

  // The maps outlive one import in a test run, so every import starts with empty ones.
  reset() {
    this.userByAccount = {};
    this.userBySession = {};
    this.userByInstallation = {};
    this.installationBySession = {};
    this.lookedUp = {};
    this.lookupCount = 0;
    this.unresolvedCount = 0;
  },

  learn(event) {
    if (event.sessionId && event.installationId) this.installationBySession[event.sessionId] = event.installationId;
    var user = event.user;
    if (!user) return;
    if (user.email && user.accountUuid) this.userByAccount[user.accountUuid] = user;
    if (event.sessionId) this.userBySession[event.sessionId] = this.better(this.userBySession[event.sessionId], user);
    if (event.installationId && user.email) this.learnInstallation(event.installationId, user);
  },

  // An installation whose events name two users (who signed in to another account) is no one's.
  learnInstallation(installationId, user) {
    var known = this.userByInstallation[installationId];
    this.userByInstallation[installationId] = known === undefined || (known && known.key === user.key) ? user : null;
  },

  // The user known by the email, of two users of the same session.
  better(known, user) {
    return known && known.email && !user.email ? known : user;
  },

  // The user the event names by the email, or else the user of the email of the account the event
  // names, or else the user of its session, or else the user of its installation, or else the account
  // the event names.
  userOf(event) {
    var own = this.withEmail(event.user);
    if (own && own.email) return own;
    var learned = this.withEmail((event.sessionId && this.userBySession[event.sessionId]) || null);
    if (learned && learned.email) return learned;
    var installationId = this.installationOf(event);
    var installed = installationId && this.userByInstallation[installationId];
    if (installed && !own && !learned) return installed;
    return own || learned || null;
  },

  // The installation which the event names, or else the installation of its session.
  installationOf(event) {
    return event.installationId || (event.sessionId && this.installationBySession[event.sessionId]) || null;
  },

  withEmail(user) {
    if (!user || user.email || !user.accountUuid) return user;
    return this.userByAccount[user.accountUuid] || user;
  },

  // Learns the users of the events of one import window, and requests from Loki the user of each
  // session which still has none, then of its installation, and the email of each account which no
  // event of the import names with an email — once per import and at most LOOKUP_LIMIT times per
  // window, so that the first days of a full import do not use up the lookups of the last ones.
  //
  // A lookup only adds the user of events which are imported anyway, so a failed lookup does not fail
  // the window with source.warnings.addObjectFailure: the next import would send the same lookups —
  // often slow searches of 30 days which find nothing — fail the same way, and never import the
  // window. The failure is reported with source.warnings.add instead, the window's events whose user
  // is not found are counted for the (unknown user) until a full reimport, and the window sends no
  // more lookups to a Loki which does not answer them.
  resolve(events, to) {
    events.forEach((event) => this.learn(event));
    this.learnAccountInstallations(events);
    var windowLookupCount = 0, windowUnresolvedCount = 0, failure = null;
    events.forEach((event) => {
      this.lookupsOf(event).forEach((lookup) => {
        var user = this.userOf(event);
        var lookupKey = `${lookup.attribute}/${lookup.value}`;
        // The installation is not looked up for an account without an email, whose email is.
        if ((user && (user.email || lookup.attribute === "user_id")) || this.lookedUp[lookupKey] || failure ||
          windowLookupCount >= this.LOOKUP_LIMIT) return;
        this.lookedUp[lookupKey] = true;
        windowLookupCount++;
        this.lookupCount++;
        var line;
        try {
          line = app.api.findUserLine(lookup.attribute, lookup.value, to);
        } catch (error) {
          // A canceled import raises the same way a failed request does.
          source.checkCanceling();
          failure = error;
          return;
        }
        var found = line && app.importers.events.normalize(line);
        if (found) this.learn(found);
      });
      if (!this.userOf(event)) {
        this.unresolvedCount++;
        windowUnresolvedCount++;
      }
    });
    // The emails of the accounts which the lookups found.
    this.learnAccountInstallations(events);
    if (failure) {
      source.warnings.add(`users/${to.substring(0, 13)}`,
        `A user lookup in Loki failed, so ${windowUnresolvedCount} events up to ${to} are counted for the ` +
        `(unknown user) until a full reimport: ${failure.message}`);
    }
  },

  // The installation of an event which names only the account of its user belongs to the user of the
  // account's email too, which another event may name later than this one, so that an installation of
  // two users is no one's also when one of them is named only by the account.
  learnAccountInstallations(events) {
    events.forEach((event) => {
      if (!event.installationId || !event.user || event.user.email) return;
      var user = this.withEmail(event.user);
      if (user.email) this.learnInstallation(event.installationId, user);
    });
  },

  // The lookups of an event without the email of its user, in the order they are tried. Codex names
  // the email on every event of a session signed in with ChatGPT and on none of a session signed in
  // with an API key, so the other events of a Codex session never name a user to look up.
  lookupsOf(event) {
    if (event.agent !== "claude_code") return [];
    var user = this.userOf(event);
    if (user && user.email) return [];
    if (user) return [{attribute: "user_account_uuid", value: user.accountUuid}];
    var lookups = [];
    if (event.sessionId) lookups.push({attribute: "session_id", value: event.sessionId});
    var installationId = this.installationOf(event);
    if (installationId) lookups.push({attribute: "user_id", value: installationId});
    return lookups;
  },

  // "janis.berzins@example.com" -> "Janis Berzins", an account without an email by its account uuid.
  displayName(user) {
    if (!user.email) return `Account ${user.key.substring(0, 8)}`;
    var words = user.email.split("@")[0].split(/[._+-]+/).filter((word) => word.length > 0);
    if (words.length === 0) return user.email;
    return words.map((word) => word.charAt(0).toUpperCase() + word.substring(1)).join(" ");
  }
};
