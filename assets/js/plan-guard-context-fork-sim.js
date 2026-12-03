(function () {
  "use strict";

  var mount = document.getElementById("plan-guard-fork-sim");
  if (!mount) return;

  var activeTab = "guard";

  var guardCases = [
    {
      label: "1. Read-Only Git & Grep Inspection",
      tool: "bash",
      input: "git --no-pager diff HEAD~1 -- internal/auth && rg -n 'VerifyToken' internal/",
      verdict: "ALLOW (SeverityRead AST)",
      allowed: true,
      astDetail:
        "mvdan/sh walks 2 CallExpr nodes (`git diff`, `rg`): zero Redirect nodes, zero CmdSubst mutators, repo state untouched.",
      explorationTokens: 6400
    },
    {
      label: "2. Write Scoped Plan Artifact",
      tool: "create",
      input: "path: .aiden/plans/oidc-clock-skew.md (2.4 KB decision-complete plan)",
      verdict: "ALLOW (Matches AllowedPlanPaths Regex)",
      allowed: true,
      astDetail:
        "Path matches `^\\.aiden/plans/[a-zA-Z0-9_-]+\\.md$`. Planner persists durable artifact without touching tracked Go source.",
      explorationTokens: 18200
    },
    {
      label: "3. Premature Edit to Source File",
      tool: "edit",
      input: "path: internal/auth/validator.go (attempting code edit before approval)",
      verdict: "BLOCKED BY PlanModeGuard",
      allowed: false,
      astDetail:
        "plan_mode_violation: mutating \"internal/auth/validator.go\" is blocked until the plan is approved; record this change in .aiden/plans/ instead.",
      explorationTokens: 18200
    },
    {
      label: "4. Unquoted Heredoc $(...) Shell Escape",
      tool: "bash",
      input: "cat << EOF > /tmp/notes.md\nStatus: $(git checkout -f main && rm -f internal/auth/legacy.go)\nEOF",
      verdict: "BLOCKED BY mvdan/sh AST",
      allowed: false,
      astDetail:
        "plan_mode_violation: unquoted Heredoc body contains CmdSubst with mutating CallExpr (`git checkout -f`, `rm -f`). Regex prefix `cat` would have missed this!",
      explorationTokens: 24600
    },
    {
      label: "5. Propose Plan + Execute in Same Turn",
      tool: "exit_plan_mode + edit",
      input: "Batch call: [exit_plan_mode(summary), edit('internal/auth/validator.go')]",
      verdict: "TURN TERMINATED AT BOUNDARY",
      allowed: false,
      astDetail:
        "Turn-Boundary Gate: `exit_plan_mode` sets TurnHalted=true and awaits human/ACP approval event. Trailing `edit` call in the same LLM response is aborted.",
      explorationTokens: 31400
    }
  ];

  var forkModes = [
    {
      key: "naive_full",
      label: "Naive Full-Prompt Subagent",
      badgeColor: "#b43c3c",
      bgTint: "#fdf2f2",
      blocks: [
        { name: "42 MCP + Built-in Tools", tok: 14500, cached: false },
        { name: "Root AGENTS.md + Memory", tok: 9200, cached: false },
        { name: "Re-explained Summary Prompt", tok: 2800, cached: false },
        { name: "10 Search Turns (Child)", tok: 22000, cached: false }
      ],
      note:
        "Assembles new tool order + child-specific system prompt -> 0% cache hit on Turn 1, pays full cold prefill for 42 unused MCP tools, AND loses parent nuance in prompt summary."
    },
    {
      key: "isolated_explore",
      label: "Lean ContextIsolated (`explore`)",
      badgeColor: "#1e4e68",
      bgTint: "#f4f8fc",
      blocks: [
        { name: "4 Read-Only Search Tools", tok: 1100, cached: false },
        { name: "Lean Explore System Prompt", tok: 650, cached: false },
        { name: "Scoped Path SpawnBrief", tok: 900, cached: false },
        { name: "10 Search Turns (Fast Model)", tok: 14800, cached: true }
      ],
      note:
        "Best for orthogonal cold codebase discovery: omits AGENTS.md, git snapshot, and 38 MCP schemas (`OmitProjectDocs + OmitMCPTools`), cutting startup tokens by 89% on a fast lightweight model."
    },
    {
      key: "byte_identical_fork",
      label: "Byte-Identical `ContextFork`",
      badgeColor: "#1f6f50",
      bgTint: "#e8f3ee",
      blocks: [
        { name: "Exact Parent Tools (Sorted)", tok: 14500, cached: true },
        { name: "Exact Parent System Prompt", tok: 9200, cached: true },
        { name: "Inherited Parent Turns 1..N-1", tok: 28400, cached: true },
        { name: "Tail UserMsg [Fork Directive]", tok: 620, cached: false }
      ],
      note:
        "Best when child needs full prior chat context (e.g., ship-readiness audit or verbose test triage): 52,100 prefix tokens hit warm KV cache at 0.1x cost (~5,830 billed token equiv.) with zero double-handoff loss!"
    },
    {
      key: "mutated_sys_fork",
      label: "Broken `ContextFork` (Mutated SysMsg)",
      badgeColor: "#b43c3c",
      bgTint: "#fdf2f2",
      blocks: [
        { name: "Exact Parent Tools (Sorted)", tok: 14500, cached: true },
        { name: "SysPrompt + Prepended Fork Role!", tok: 9450, cached: false },
        { name: "Inherited Parent Turns 1..N-1 (BUST!)", tok: 28400, cached: false },
        { name: "Tail UserMsg [Task]", tok: 400, cached: false }
      ],
      note:
        "Classic Go bug: prepending 'You are a forked subagent' to SystemMessage invalidates the left-to-right KV cache right after Tools, forcing 37,850 tokens of cold prefill!"
    }
  ];

  var selectedGuardIdx = 3;
  var clearContextOnApprove = true;
  var selectedForkIdx = 2;

  function render() {
    var html =
      '<div style="border:2px solid #1e4e68;border-radius:12px;background:#fffdf8;padding:18px;margin:24px 0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#17283c;">' +
      '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px;">' +
      '<div><strong style="font-size:16px;">Interactive Workbench: Go PlanModeGuard &amp; ContextFork Prefix Inspector</strong>' +
      '<div style="font-size:12.5px;color:#465a6e;">Switch tabs to test deterministic Plan Mode enforcement or inspect subagent KV-cache prefix math.</div></div>' +
      '<div style="display:flex;gap:8px;">' +
      '<button type="button" data-tab="guard" style="cursor:pointer;padding:7px 13px;border-radius:6px;border:1.5px solid #1e4e68;font-weight:700;font-size:12px;background:' +
      (activeTab === "guard" ? "#1e4e68" : "#ffffff") +
      ";color:" +
      (activeTab === "guard" ? "#ffffff" : "#1e4e68") +
      ';">1. PlanModeGuard &amp; Context Wipe</button>' +
      '<button type="button" data-tab="fork" style="cursor:pointer;padding:7px 13px;border-radius:6px;border:1.5px solid #1f6f50;font-weight:700;font-size:12px;background:' +
      (activeTab === "fork" ? "#1f6f50" : "#ffffff") +
      ";color:" +
      (activeTab === "fork" ? "#ffffff" : "#1f6f50") +
      ';">2. Isolated vs. ContextFork KV Math</button>' +
      "</div></div>";

    if (activeTab === "guard") {
      var gc = guardCases[selectedGuardIdx];
      var postApproveTokens = clearContextOnApprove ? 4200 : 35600;
      var headroomPct = Math.round(((128000 - postApproveTokens) / 128000) * 100);

      html +=
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:7px;margin-bottom:12px;">';
      guardCases.forEach(function (c, idx) {
        var active = idx === selectedGuardIdx;
        var col = c.allowed ? "#1f6f50" : "#b43c3c";
        html +=
          '<button type="button" data-guard="' +
          idx +
          '" style="cursor:pointer;padding:8px 10px;border-radius:7px;border:1.5px solid ' +
          (active ? col : "#c9d8e6") +
          ";background:" +
          (active ? col : "#f4f8fc") +
          ";color:" +
          (active ? "#ffffff" : "#17283c") +
          ';text-align:left;font-size:11.5px;font-weight:700;">' +
          c.label +
          "</button>";
      });
      html +=
        "</div>" +
        '<div style="background:' +
        (gc.allowed ? "#e8f3ee" : "#fdf2f2") +
        ";border:1.5px solid " +
        (gc.allowed ? "#1f6f50" : "#b43c3c") +
        ';border-radius:8px;padding:13px;margin-bottom:14px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">' +
        '<span style="font-family:monospace;font-size:12.5px;font-weight:700;">Tool: ' +
        gc.tool +
        "</span>" +
        '<span style="background:' +
        (gc.allowed ? "#1f6f50" : "#b43c3c") +
        ';color:#ffffff;padding:3px 10px;border-radius:12px;font-size:11px;font-weight:700;">' +
        gc.verdict +
        "</span></div>" +
        '<pre style="background:#17283c;color:#f0f3f6;padding:10px;border-radius:6px;font-size:11.5px;overflow-x:auto;margin:0 0 9px 0;">' +
        gc.input.replace(/</g, "&lt;").replace(/>/g, "&gt;") +
        "</pre>" +
        '<div style="font-size:12.5px;"><strong>Middleware Trace:</strong> ' +
        gc.astDetail +
        "</div></div>" +
        '<div style="background:#f4f8fc;border:1.5px solid #1e4e68;border-radius:8px;padding:12px;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">' +
        '<div><strong style="font-size:13px;">Phase 5 Transition: Plan Approval Context Policy</strong>' +
        '<div style="font-size:12px;color:#465a6e;">Exploration burned 31,400 tokens of grep misses &amp; dead-end reads during planning.</div></div>' +
        '<button type="button" data-toggle-wipe="1" style="cursor:pointer;padding:7px 12px;border-radius:6px;border:1.5px solid #1f6f50;background:' +
        (clearContextOnApprove ? "#1f6f50" : "#ffffff") +
        ";color:" +
        (clearContextOnApprove ? "#ffffff" : "#1f6f50") +
        ';font-weight:700;font-size:12px;">' +
        (clearContextOnApprove
          ? "Approve &amp; Clear Exploration Context: ON"
          : "Keep Full Exploration History: OFF") +
        "</button></div>" +
        '<div style="margin-top:10px;font-size:12.5px;">' +
        "<strong>Act Turn 1 Starting Prompt:</strong> " +
        postApproveTokens.toLocaleString() +
        " tokens (" +
        headroomPct +
        "% of 128K window free for implementation) — " +
        (clearContextOnApprove
          ? "seeded cleanly with <code>[Request + Approved Plan.md + Top 5 File Paths]</code>."
          : "carrying 31,400 tokens of stale planning dead ends into every edit turn.") +
        "</div></div>";
    } else {
      var fm = forkModes[selectedForkIdx];
      var rawTotal = 0;
      var billedEquiv = 0;
      fm.blocks.forEach(function (b) {
        rawTotal += b.tok;
        billedEquiv += b.cached ? Math.round(b.tok * 0.1) : b.tok;
      });

      html +=
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin-bottom:14px;">';
      forkModes.forEach(function (m, idx) {
        var active = idx === selectedForkIdx;
        html +=
          '<button type="button" data-fork="' +
          idx +
          '" style="cursor:pointer;padding:8px 10px;border-radius:7px;border:1.5px solid ' +
          m.badgeColor +
          ";background:" +
          (active ? m.badgeColor : "#ffffff") +
          ";color:" +
          (active ? "#ffffff" : m.badgeColor) +
          ';font-weight:700;font-size:12px;text-align:left;">' +
          m.label +
          "</button>";
      });
      html +=
        "</div>" +
        '<div style="background:' +
        fm.bgTint +
        ";border:1.5px solid " +
        fm.badgeColor +
        ';border-radius:8px;padding:14px;">' +
        '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;">' +
        '<strong style="font-size:14px;">' +
        fm.label +
        "</strong>" +
        '<span style="font-size:12.5px;font-weight:700;color:' +
        fm.badgeColor +
        ';">Raw Sequence: ' +
        rawTotal.toLocaleString() +
        " tok &rarr; Effective Billed: " +
        billedEquiv.toLocaleString() +
        " tok equiv.</span></div>" +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;margin-bottom:12px;">';

      fm.blocks.forEach(function (b) {
        html +=
          '<div style="background:#ffffff;border:1.5px solid ' +
          (b.cached ? "#1f6f50" : "#c05c5c") +
          ';border-radius:6px;padding:8px 10px;font-size:12px;">' +
          '<div style="font-weight:700;">' +
          b.name +
          "</div>" +
          '<div style="margin-top:4px;color:' +
          (b.cached ? "#1f6f50" : "#b43c3c") +
          ';font-weight:700;font-size:11px;">' +
          b.tok.toLocaleString() +
          " tok · " +
          (b.cached ? "KV CACHED (0.1x)" : "COLD PREFILL (1.0x)") +
          "</div></div>";
      });

      html +=
        "</div>" +
        '<div style="font-size:12.5px;background:#ffffff;padding:10px 12px;border-radius:6px;border:1px solid #d8e2ec;">' +
        "<strong>Architectural Takeaway:</strong> " +
        fm.note +
        "</div></div>";
    }

    html += "</div>";
    mount.innerHTML = html;

    Array.prototype.forEach.call(
      mount.querySelectorAll("button[data-tab]"),
      function (btn) {
        btn.addEventListener("click", function () {
          activeTab = btn.getAttribute("data-tab");
          render();
        });
      }
    );
    Array.prototype.forEach.call(
      mount.querySelectorAll("button[data-guard]"),
      function (btn) {
        btn.addEventListener("click", function () {
          selectedGuardIdx = parseInt(btn.getAttribute("data-guard"), 10);
          render();
        });
      }
    );
    var wipeBtn = mount.querySelector("button[data-toggle-wipe]");
    if (wipeBtn) {
      wipeBtn.addEventListener("click", function () {
        clearContextOnApprove = !clearContextOnApprove;
        render();
      });
    }
    Array.prototype.forEach.call(
      mount.querySelectorAll("button[data-fork]"),
      function (btn) {
        btn.addEventListener("click", function () {
          selectedForkIdx = parseInt(btn.getAttribute("data-fork"), 10);
          render();
        });
      }
    );
  }

  render();
})();
