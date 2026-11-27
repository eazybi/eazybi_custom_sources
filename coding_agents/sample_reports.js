app.defineSampleReports((samples) => {
  var folderName = "Samples Coding Agents";

  // The days of the period the Time page filter selects. The usage of a coding agent changes from
  // day to day, so the reports start on the last 30 days.
  var TIME_ROWS = {
    name: "Time",
    selected_set: ["[Time].[Last 30 days]"],
    selected_set_expression: "DescendantsSet({{selected_set}}, [Time].[Day])"
  };

  // A calculated Time member is shown as the current page selection only when the page dimension
  // lists it in `members` as well — without that the filter reads "(none)".
  var TIME_PAGE_CURRENT = ["[Time].[Last 30 days]"];
  var TIME_PAGE_MEMBERS = [{full_name: "[Time].[Last 30 days]", name: "Last 30 days"}];
  var TIME_PAGE_SET = ["[Time].[All Times]", "[Time].[Last 30 days]", "[Time].[Current month]",
                       "[Time].[Previous month]", "[Time].[Last 12 months]"];

  // The Time page filter of a report that also has Time on rows.
  var TIME_PAGE_DUPLICATE = {
    name: "Time",
    duplicate: true,
    selected_set: TIME_PAGE_SET,
    current_page_members: TIME_PAGE_CURRENT,
    members: TIME_PAGE_MEMBERS
  };

  // The Time page filter of a report that does not have Time on rows, and of the dashboard.
  var TIME_PAGE = {
    name: "Time",
    selected_set: TIME_PAGE_SET,
    current_page_members: TIME_PAGE_CURRENT,
    members: TIME_PAGE_MEMBERS
  };

  // A page filter on the All member of a dimension, so that users discover what they can filter a
  // sample report by.
  function allPages(dimensionNames) {
    return dimensionNames.map((dimensionName) =>
      ({name: dimensionName, selected_set: [`[${dimensionName}].DefaultMember`]}));
  }

  // A dimension that is both on rows and in pages: the rows expand the page selection into the
  // members of the level, so that the page filter — and the dashboard filter linked to it — moves
  // the rows with it.
  function levelRows(dimensionName, allMemberName, levelName) {
    return {
      name: dimensionName,
      selected_set: [`[${dimensionName}].[${allMemberName}]`],
      selected_set_expression: `DescendantsSet({{selected_set}}, [${dimensionName}].[${levelName}])`
    };
  }

  function duplicatePage(dimensionName) {
    return {name: dimensionName, duplicate: true, selected_set: [`[${dimensionName}].DefaultMember`]};
  }

  // The dimensions the dashboard filters all its reports by; every report repeats them in its own
  // pages, a report that has one of them on rows with the duplicate page pattern above.
  //
  // The user prompts and the tool calls have no model. The reports which show them next to the
  // measures of the model requests keep the Model page on purpose: a Model selection filters the cost,
  // the tokens and the sessions, and leaves the User prompts and Tool calls columns empty. Only the
  // reports which show no measure of a model leave the Model page out.
  var DASHBOARD_DIMENSIONS = ["User", "Coding Agent", "Model"];

  samples.report({
    name: "Cost and tokens over time",
    folderName: folderName,
    resultView: "line_chart",
    definition: {
      columns: {dimensions: [
        {name: "Measures", selected_set: ["[Measures].[Cost USD]", "[Measures].[Total tokens]"]}
      ]},
      rows: {dimensions: [TIME_ROWS]},
      pages: {dimensions: [TIME_PAGE_DUPLICATE].concat(allPages(DASHBOARD_DIMENSIONS.concat(["Query Source"])))},
      options: {nonempty: true},
      view: {
        current: "line_chart",
        line_chart: {series_options: {
          "Cost USD": {type: "column", color: samples.color("$blue-6")},
          // Millions of tokens beside tens of dollars, on a second axis.
          "Total tokens": {type: "line", separateAxis: 1, color: samples.color("$orange-6")}
        }}
      }
    }
  });

  samples.report({
    name: "Usage by user",
    folderName: folderName,
    resultView: "table",
    definition: {
      columns: {dimensions: [
        {name: "Measures", selected_set: [
          "[Measures].[Cost USD]",
          "[Measures].[Total tokens]",
          "[Measures].[Sessions]",
          "[Measures].[User prompts]",
          "[Measures].[Cost per user prompt]",
          "[Measures].[Tool calls]",
          "[Measures].[Cache hit rate]"
        ]}
      ]},
      rows: {
        dimensions: [levelRows("User", "All Users", "User")],
        order_by: {expression: ["[Measures].[Cost USD]"], order: "DESC"}
      },
      // The Model page stays, see DASHBOARD_DIMENSIONS.
      pages: {dimensions: [TIME_PAGE, duplicatePage("User")].concat(allPages(["Coding Agent", "Model"]))},
      options: {nonempty: true},
      view: {current: "table"}
    }
  });

  samples.report({
    name: "Usage by repository",
    folderName: folderName,
    resultView: "table",
    definition: {
      columns: {dimensions: [
        {name: "Measures", selected_set: [
          "[Measures].[Cost USD]",
          "[Measures].[Total tokens]",
          "[Measures].[Users]",
          "[Measures].[Sessions]",
          "[Measures].[User prompts]",
          "[Measures].[Cost per session]",
          "[Measures].[Tool calls]"
        ]}
      ]},
      rows: {
        dimensions: [levelRows("Repository", "All Repositories", "Repository")],
        order_by: {expression: ["[Measures].[Cost USD]"], order: "DESC"}
      },
      // The Model page stays, see DASHBOARD_DIMENSIONS.
      pages: {dimensions: [TIME_PAGE, duplicatePage("Repository")].concat(allPages(DASHBOARD_DIMENSIONS))},
      options: {nonempty: true},
      view: {current: "table"}
    }
  });

  samples.report({
    name: "Cost by model",
    folderName: folderName,
    resultView: "bar_chart",
    definition: {
      columns: {dimensions: [
        {name: "Measures", selected_set: ["[Measures].[Cost USD]"]}
      ]},
      rows: {
        dimensions: [levelRows("Model", "All Models", "Model")],
        order_by: {expression: ["[Measures].[Cost USD]"], order: "DESC"}
      },
      pages: {dimensions: [TIME_PAGE, duplicatePage("Model")].concat(allPages(["User", "Coding Agent"]))},
      options: {nonempty: true},
      view: {
        current: "bar_chart",
        bar_chart: {series_options: {"Cost USD": {color: samples.color("$purple-6")}}}
      }
    }
  });

  // Which part of the work the cost goes to: the main conversation, the subagents or the auxiliary
  // requests such as titles, prompt suggestions and compactions.
  samples.report({
    name: "Cost by query source",
    folderName: folderName,
    resultView: "bar_chart",
    definition: {
      columns: {dimensions: [
        {name: "Measures", selected_set: ["[Measures].[Cost USD]"]}
      ]},
      rows: {dimensions: [{name: "Query Source", selected_set: ["[Query Source].[Category].Members"]}]},
      pages: {dimensions: [TIME_PAGE].concat(allPages(DASHBOARD_DIMENSIONS.concat(["Subagent", "Skill"])))},
      options: {nonempty: true},
      view: {
        current: "bar_chart",
        bar_chart: {series_options: {"Cost USD": {color: samples.color("$teal-7")}}}
      }
    }
  });

  samples.report({
    name: "Usage by coding agent",
    folderName: folderName,
    resultView: "table",
    definition: {
      columns: {dimensions: [
        {name: "Measures", selected_set: [
          "[Measures].[Users]",
          "[Measures].[Sessions]",
          "[Measures].[User prompts]",
          "[Measures].[Cost USD]",
          "[Measures].[Cost per session]"
        ]}
      ]},
      rows: {dimensions: [levelRows("Coding Agent", "All Coding Agents", "Client")]},
      // The Model page stays, see DASHBOARD_DIMENSIONS.
      pages: {dimensions: [TIME_PAGE, duplicatePage("Coding Agent")].concat(allPages(["User", "Model"]))},
      options: {nonempty: true},
      view: {current: "table"}
    }
  });

  samples.report({
    name: "Tool calls by tool",
    folderName: folderName,
    resultView: "table",
    definition: {
      columns: {dimensions: [
        {name: "Measures", selected_set: [
          "[Measures].[Tool calls]",
          "[Measures].[Tool failure rate]",
          "[Measures].[Tool calls rejected]",
          "[Measures].[Average tool duration seconds]"
        ]}
      ]},
      rows: {
        dimensions: [{name: "Tool", selected_set: ["[Tool].[Tool].Members"]}],
        order_by: {expression: ["[Measures].[Tool calls]"], order: "DESC"}
      },
      pages: {dimensions: [TIME_PAGE].concat(allPages(["User", "Coding Agent", "Tool Status", "MCP Server"]))},
      options: {nonempty: true},
      view: {current: "table"}
    }
  });

  // When the team works with the coding agents.
  samples.report({
    name: "Prompts by hour",
    folderName: folderName,
    resultView: "bar_chart",
    definition: {
      columns: {dimensions: [
        {name: "Measures", selected_set: ["[Measures].[User prompts]"]}
      ]},
      rows: {dimensions: [{name: "Hour", selected_set: ["[Hour].[Hour].Members"]}]},
      // The user prompts have no model, so the Model page of the dashboard does not filter them.
      pages: {dimensions: [TIME_PAGE].concat(allPages(["User", "Coding Agent", "Week Day"]))},
      options: {nonempty: true},
      view: {
        current: "bar_chart",
        bar_chart: {series_options: {"User prompts": {color: samples.color("$teal-3")}}}
      }
    }
  });

  samples.dashboard({
    name: "Coding agents usage",
    reports: [
      {folderName: folderName, name: "Cost and tokens over time", width: 100},
      {folderName: folderName, name: "Cost by model", width: 50, clear: "left"},
      {folderName: folderName, name: "Cost by query source", width: 50},
      {folderName: folderName, name: "Usage by user", width: 100, clear: "left"},
      {folderName: folderName, name: "Usage by repository", width: 100, clear: "left"},
      {folderName: folderName, name: "Usage by coding agent", width: 50, clear: "left"},
      {folderName: folderName, name: "Prompts by hour", width: 50},
      {folderName: folderName, name: "Tool calls by tool", width: 100, clear: "left"}
    ],
    definition: {
      pages: [TIME_PAGE].concat(allPages(DASHBOARD_DIMENSIONS)),
      pages_options: {hide_common: true}
    }
  });
});
