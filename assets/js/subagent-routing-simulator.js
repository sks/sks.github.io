(function () {
  "use strict";

  var mount = document.getElementById("subagent-routing-sim");
  if (!mount) return;

  var tasks = [
    {
      id: "contiguous_trace",
      title: "1. Trace OIDC Token Bug (3 Files)",
      subtitle: "Single causal chain: Handler -> Validator -> JWKS Cache",
      recommended: "inline",
      probeSummary:
        "Lightweight probe: grep('ValidateIDToken', files_with_matches) -> 3 files in internal/oidc/ (~780 tokens).",
      strategies: {
        inline: {
          verdict: "OPTIMAL ROUTE",
          badgeColor: "#1f6f50",
          bgTint: "#e8f3ee",
          billedTokens: 11400,
          multiplier: "1.0x",
          wallSec: 14,
          parentPollutionPct: 14,
          fidelity: "100% (exact structs stay in working memory for edit)",
          failureMode: "None — contiguous causal trace stays in one cognitive loop.",
          steps: [
            "Turn 1: grep('ValidateIDToken') -> 3 matching files (780 tok)",
            "Turn 2: view internal/oidc/validator.go & jwks.go in parallel (3,400 tok)",
            "Turn 3: Spot clock-skew bug on line 142 -> edit + go test ./internal/oidc/... (PASS)"
          ]
        },
        offload: {
          verdict: "UNNECESSARY OVERHEAD",
          badgeColor: "#b57c1e",
          bgTint: "#fff8eb",
          billedTokens: 13900,
          multiplier: "1.2x",
          wallSec: 18,
          parentPollutionPct: 12,
          fidelity: "98% (extra indirection on tiny 3 KB files)",
          failureMode: "Minor latency tax — files are small and needed directly for editing.",
          steps: [
            "Turn 1: Probe 3 files -> spill small outputs to scratch handles",
            "Turn 2: Re-read full lines anyway before editing validator.go",
            "Turn 3: Apply edit + run go test"
          ]
        },
        explore_fork: {
          verdict: "ANTI-PATTERN: MICRO-SHARDING",
          badgeColor: "#b43c3c",
          bgTint: "#fdf2f2",
          billedTokens: 38600,
          multiplier: "3.4x",
          wallSec: 39,
          parentPollutionPct: 18,
          fidelity: "72% (Double-Handoff Loss — parent still re-reads file to edit!)",
          failureMode:
            "Failure #4 (Double-Handoff Loss) + Restraint Rule #1 Violation: child summarizes validator.go, then parent has to view validator.go AGAIN to get exact lines for edit.",
          steps: [
            "Turn 1: Parent spawns explore('trace OIDC validation') -> cold-start prefill",
            "Turn 2: Subagent reads 3 files across 4 turns -> returns 1,200-token prose summary",
            "Turn 3: Parent realizes summary lacks exact line context -> re-reads validator.go itself!",
            "Turn 4: Parent edits + runs go test (paid twice for the same 3 files)"
          ]
        },
        naive_swarm: {
          verdict: "CATASTROPHIC: 11.8x TOKEN TAX",
          badgeColor: "#b43c3c",
          bgTint: "#fdf2f2",
          billedTokens: 134500,
          multiplier: "11.8x",
          wallSec: 74,
          parentPollutionPct: 36,
          fidelity: "58% (Sycophantic Confirmation + Duplicate Reads)",
          failureMode:
            "Failure #1 (Blind Turn-1 Fan-Out) + #2 (Redundant Exploration): 4 workers cold-boot full AGENTS.md + 42 MCP tools and read the exact same 3 OIDC files.",
          steps: [
            "Turn 1: Blindly spawns Researcher, Security Auditor, Architect, and Coder on Turn 1",
            "Turn 2: All 4 workers load 24 KB tool schemas and read internal/oidc/validator.go",
            "Turn 3: Passed hypothesis ('is Redis dropping keys?') confirmed sycophantically by Worker 2",
            "Turn 4: Lead untangles conflicting summaries, re-reads code, fixes 4-line clock skew"
          ]
        }
      }
    },
    {
      id: "fat_test_log",
      title: "2. Triage 180 KB Failing Test Log",
      subtitle: "Integration suite emits 2,900 lines of verbose stack & SQL debug logs",
      recommended: "offload",
      probeSummary:
        "Lightweight probe: 1 command (`go test ./integration/...`) produces 180 KB (~45,000 raw tokens) with 2 failing assertions near line 2,410.",
      strategies: {
        inline: {
          verdict: "CONTEXT ROT TRAP",
          badgeColor: "#b43c3c",
          bgTint: "#fdf2f2",
          billedTokens: 168000,
          multiplier: "4.3x",
          wallSec: 34,
          parentPollutionPct: 78,
          fidelity: "64% (Either overflows window or pays 45K tokens on every subsequent turn)",
          failureMode:
            "Context Rot (O(n^2) dilution): dumping 45K disposable log tokens inline taxes Turns 2, 3, and 4—or naive head-truncation slices off line 2,410!",
          steps: [
            "Turn 1: Dump raw 180 KB test output directly into main transcript (+45K tokens)",
            "Turn 2: Every subsequent file view & edit re-processes those 45K dead log tokens",
            "Turn 3: Compaction fires early at Turn 5, summarizing away earlier user constraints"
          ]
        },
        offload: {
          verdict: "OPTIMAL ROUTE (-46.9% CURSOR PATTERN)",
          badgeColor: "#1f6f50",
          bgTint: "#e8f3ee",
          billedTokens: 24200,
          multiplier: "0.6x",
          wallSec: 17,
          parentPollutionPct: 9,
          fidelity: "100% (Exact panic stack extracted in 1 rg / CCR query)",
          failureMode: "None — filesystem / CCR handle acts as external memory with zero child spawn.",
          steps: [
            "Turn 1: bash output > 16 KB spills to scratch/⟦ccr:8a31f0⟧; inline shows exit=1 + tail summary",
            "Turn 2: Lead runs grep('--- FAIL:|panic:', scratch_log) -> 28 exact lines (620 tok)",
            "Turn 3: Lead views failing test + fixes race condition in 1 loop"
          ]
        },
        explore_fork: {
          verdict: "STRONG ALTERNATIVE (TASK / FORK)",
          badgeColor: "#1e4e68",
          bgTint: "#f4f8fc",
          billedTokens: 39100,
          multiplier: "1.0x",
          wallSec: 26,
          parentPollutionPct: 8,
          fidelity: "94% (Clean parent window; slight subagent turn latency)",
          failureMode:
            "Works well when multiple test binaries must be triaged + retried; slightly slower than scratch grep for a single command.",
          steps: [
            "Turn 1: Spawn lightweight `task` or KV-cached `fork` ('run integration tests, return failing stacks')",
            "Turn 2: Child absorbs 45K log tokens in disposable context -> returns 900-token failure receipt",
            "Turn 3: Parent context stays 92% clean; applies fix directly"
          ]
        },
        naive_swarm: {
          verdict: "ANTI-PATTERN: PARENT PEEKING",
          badgeColor: "#b43c3c",
          bgTint: "#fdf2f2",
          billedTokens: 149000,
          multiplier: "3.8x",
          wallSec: 52,
          parentPollutionPct: 71,
          fidelity: "70% (Paid subagent cost AND polluted parent anyway)",
          failureMode:
            "Failure #2 (Parent Peeking mid-flight): parent launches background test agent, gets impatient, and `cat`s the raw output file into its own context.",
          steps: [
            "Turn 1: Spawn 3 background test subagents across packages",
            "Turn 2: Parent peeks at raw background output_file mid-flight (+42K raw tokens in parent!)",
            "Turn 3: Subagent summaries arrive anyway -> duplicate tokens in parent context"
          ]
        }
      }
    },
    {
      id: "orthogonal_audit",
      title: "3. Map Deprecated SDK Across 38 Files",
      subtitle: "4 independent subsystems: Auth, Billing, Webhooks, CLI",
      recommended: "explore_fork",
      probeSummary:
        "Lightweight probe: grep('legacyv1\\.', files_with_matches) -> 38 files across 4 disjoint top-level packages.",
      strategies: {
        inline: {
          verdict: "SLOW & CONTEXT-BLOWING",
          badgeColor: "#b43c3c",
          bgTint: "#fdf2f2",
          billedTokens: 142000,
          multiplier: "1.9x",
          wallSec: 96,
          parentPollutionPct: 86,
          fidelity: "76% (Late-file attention degradation after 30 sequential reads)",
          failureMode:
            "Context Rot: reading 38 files sequentially fills 86% of the parent window before a single line of migration plan is written.",
          steps: [
            "Turns 1–9: Sequentially read 38 files across auth, billing, webhooks, and cli",
            "Turn 10: 112K tokens of raw code sit in context; model misses 2 subtle webhook call sites",
            "Turn 11: Forced mid-plan compaction drops exact line numbers from auth/"
          ]
        },
        offload: {
          verdict: "STILL SEQUENTIAL",
          badgeColor: "#b57c1e",
          bgTint: "#fff8eb",
          billedTokens: 89000,
          multiplier: "1.2x",
          wallSec: 78,
          parentPollutionPct: 44,
          fidelity: "85% (Lower bloat, but single thread still inspects 4 modules serially)",
          failureMode: "Misses 4-way wall-clock parallelism across genuinely orthogonal read-only planes.",
          steps: [
            "Turn 1: Probe identifies 38 files across 4 packages",
            "Turns 2–8: Single agent greps & slices each package one after another (78s wall)"
          ]
        },
        explore_fork: {
          verdict: "OPTIMAL ROUTE (4 LEAN EXPLORE AGENTS)",
          badgeColor: "#1f6f50",
          bgTint: "#e8f3ee",
          billedTokens: 74500,
          multiplier: "1.0x",
          wallSec: 28,
          parentPollutionPct: 11,
          fidelity: "97% (Non-overlapping path scopes + ClosureCard file:line citations)",
          failureMode: "None — read-only orthogonal tracks parallelize cleanly with AGENTS.md/MCP stripped.",
          steps: [
            "Turn 1: Probe finds 4 disjoint dirs -> spawn 4 parallel lean `explore` agents with crisp path scopes",
            "Turn 2: Each `explore` burns ~16K disposable tokens (omitting AGENTS.md & 42 MCP schemas)",
            "Turn 3: 4 ClosureCards (~1.4K tokens each) return exact file:line tables; parent stays 89% free!"
          ]
        },
        naive_swarm: {
          verdict: "OVER-SPAWNED + DUPLICATE READS",
          badgeColor: "#b43c3c",
          bgTint: "#fdf2f2",
          billedTokens: 248000,
          multiplier: "3.3x",
          wallSec: 68,
          parentPollutionPct: 34,
          fidelity: "79% (Overlapping prompts + full MCP schema cold-start x 12)",
          failureMode:
            "Failure #1 + #5 (Token Multiplication): spawning 12 loosely-briefed full-prompt agents pays 12 x 24 KB schema overhead and causes overlapping grep sweeps.",
          steps: [
            "Turn 1: Spawns 12 narrow subagents BEFORE probing directory layout",
            "Turn 2: 5 subagents grep the whole repo because briefs lacked path boundaries",
            "Turn 3: Straggler agent hits 25-turn cap; parent waits 68s and pays 248K tokens"
          ]
        }
      }
    },
    {
      id: "parallel_feature_write",
      title: "4. Implement Cross-Cutting Feature (Write)",
      subtitle: "Add tenant rate-limit headers across API Router + Redis Limiter",
      recommended: "worktree_plan",
      probeSummary:
        "Lightweight probe: 6 files across pkg/ratelimit and pkg/httpserver sharing RateLimitDecision struct & error contract.",
      strategies: {
        inline: {
          verdict: "SOLID FOR MEDIUM SCOPE (SERIAL WRITE)",
          badgeColor: "#1f6f50",
          bgTint: "#e8f3ee",
          billedTokens: 46200,
          multiplier: "1.0x",
          wallSec: 48,
          parentPollutionPct: 31,
          fidelity: "100% (Zero implicit-decision mismatch between Limiter & Router)",
          failureMode: "None — lead agent holds shared RateLimitDecision type contract across both edits.",
          steps: [
            "Plan Mode: Probe 6 files -> write decision-complete plan -> Approve & Clear Context",
            "Act Turn 1: Update RateLimitDecision struct in pkg/ratelimit",
            "Act Turn 2: Wire X-RateLimit-Remaining header in pkg/httpserver + run go test ./..."
          ]
        },
        offload: {
          verdict: "COMPLEMENTARY (FOR TEST LOGS)",
          badgeColor: "#1e4e68",
          bgTint: "#f4f8fc",
          billedTokens: 42800,
          multiplier: "0.9x",
          wallSec: 45,
          parentPollutionPct: 22,
          fidelity: "100% (Serial lead edits + offloaded test suite output)",
          failureMode: "None — combines single-writer consistency with clean test-output handling.",
          steps: [
            "Plan Mode: Approve & Clear Planning Context -> start clean execution window",
            "Act Turns 1–2: Single lead edits both packages coherently; test logs compact via CCR"
          ]
        },
        explore_fork: {
          verdict: "GREAT FOR PRE-EDIT AUDIT ONLY",
          badgeColor: "#1e4e68",
          bgTint: "#f4f8fc",
          billedTokens: 54900,
          multiplier: "1.2x",
          wallSec: 51,
          parentPollutionPct: 19,
          fidelity: "96% (Read-only fork checks edge cases; lead still writes code)",
          failureMode:
            "Safe as long as `fork` stays read-only (audit/test) and lead owns the shared struct edits.",
          steps: [
            "Plan Mode: Lead designs shared RateLimitDecision contract",
            "Act Turn 1–2: Lead implements code; spawns `fork` to audit callers & run race tests"
          ]
        },
        naive_swarm: {
          verdict: "THE 'FLAPPY BIRD' WRITE COLLISION",
          badgeColor: "#b43c3c",
          bgTint: "#fdf2f2",
          billedTokens: 196000,
          multiplier: "4.2x",
          wallSec: 118,
          parentPollutionPct: 52,
          fidelity: "31% (Broken build + git working-tree overwrite)",
          failureMode:
            "Failure #3 (Cognition's Implicit-Decision Conflict + Shared Working Tree): Worker A defines RetryAfter as time.Duration; Worker B assumes Unix epoch int64 and overwrites shared files!",
          steps: [
            "Turn 1: Lead delegates 'implement limiter' to Worker A and 'implement middleware' to Worker B in same dir",
            "Turn 2: Worker A writes RetryAfterSeconds int; Worker B writes RetryAfter time.Time",
            "Turn 3: Both run `go mod tidy` / `gofmt` concurrently on shared checkout -> corrupted diff",
            "Turn 4: Compile fails; lead spends 4 repair turns rewriting both workers' code from scratch"
          ]
        }
      }
    }
  ];

  var strategyMeta = [
    { key: "inline", label: "Direct Inline Loop" },
    { key: "offload", label: "Filesystem / CCR Offload" },
    { key: "explore_fork", label: "Selective Explore / Fork" },
    { key: "naive_swarm", label: "Naive Multi-Agent Swarm" }
  ];

  var selectedTaskIdx = 0;
  var selectedStratKey = "inline";

  function render() {
    var task = tasks[selectedTaskIdx];
    var strat = task.strategies[selectedStratKey];

    var html =
      '<div style="border:2px solid #1e4e68;border-radius:12px;background:#fffdf8;padding:18px;margin:24px 0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#17283c;">' +
      '<div style="margin-bottom:12px;">' +
      '<strong style="font-size:16px;">Interactive Simulator: Reason &rarr; Lightweight Probe &rarr; Route Workbench</strong>' +
      '<div style="font-size:12.5px;color:#465a6e;margin-top:2px;">Pick an engineering task, then compare how each orchestration strategy impacts billed tokens, parent context rot, handoff fidelity, and failure modes.</div>' +
      "</div>" +
      '<div style="font-size:11.5px;font-weight:700;color:#1e4e68;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px;">Step 1: Choose Engineering Task</div>' +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;margin-bottom:14px;">';

    tasks.forEach(function (t, idx) {
      var active = idx === selectedTaskIdx;
      html +=
        '<button type="button" data-task="' +
        idx +
        '" style="cursor:pointer;padding:9px 11px;border-radius:8px;border:1.5px solid ' +
        (active ? "#1e4e68" : "#c9d8e6") +
        ";background:" +
        (active ? "#1e4e68" : "#f4f8fc") +
        ";color:" +
        (active ? "#ffffff" : "#17283c") +
        ';text-align:left;font-size:12px;font-weight:700;">' +
        t.title +
        '<div style="font-weight:400;font-size:11px;opacity:0.9;margin-top:3px;">' +
        t.subtitle +
        "</div></button>";
    });

    html +=
      "</div>" +
      '<div style="background:#f4f8fc;border-left:4px solid #1e4e68;padding:9px 12px;border-radius:6px;font-size:12.5px;margin-bottom:14px;">' +
      "<strong>Lightweight Direct Probe (Turn 1):</strong> " +
      task.probeSummary +
      "</div>" +
      '<div style="font-size:11.5px;font-weight:700;color:#1e4e68;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px;">Step 2: Compare Orchestration Strategy</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px;">';

    strategyMeta.forEach(function (sm) {
      var sData = task.strategies[sm.key];
      var active = sm.key === selectedStratKey;
      html +=
        '<button type="button" data-strat="' +
        sm.key +
        '" style="cursor:pointer;flex:1;min-width:150px;padding:8px 10px;border-radius:7px;border:1.8px solid ' +
        sData.badgeColor +
        ";background:" +
        (active ? sData.badgeColor : "#ffffff") +
        ";color:" +
        (active ? "#ffffff" : sData.badgeColor) +
        ';font-weight:700;font-size:12px;">' +
        sm.label +
        '<div style="font-weight:400;font-size:10.5px;margin-top:2px;opacity:0.92;">' +
        sData.billedTokens.toLocaleString() +
        " tok (" +
        sData.multiplier +
        ")</div></button>";
    });

    html +=
      "</div>" +
      '<div style="background:' +
      strat.bgTint +
      ";border:1.5px solid " +
      strat.badgeColor +
      ';border-radius:9px;padding:14px;margin-bottom:12px;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">' +
      '<span style="font-weight:700;font-size:14px;">Outcome Diagnosis</span>' +
      '<span style="background:' +
      strat.badgeColor +
      ';color:#ffffff;padding:3px 10px;border-radius:12px;font-size:11px;font-weight:700;">' +
      strat.verdict +
      "</span></div>" +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:9px;font-size:12.5px;margin-bottom:12px;">' +
      '<div style="background:#ffffff;padding:8px 10px;border-radius:6px;border:1px solid #d8e2ec;"><strong>Total Billed Tokens:</strong><br/>' +
      strat.billedTokens.toLocaleString() +
      " (" +
      strat.multiplier +
      ")</div>" +
      '<div style="background:#ffffff;padding:8px 10px;border-radius:6px;border:1px solid #d8e2ec;"><strong>End-to-End Wall Time:</strong><br/>~' +
      strat.wallSec +
      "s</div>" +
      '<div style="background:#ffffff;padding:8px 10px;border-radius:6px;border:1px solid #d8e2ec;"><strong>Parent Context Consumed:</strong><br/>' +
      strat.parentPollutionPct +
      "% of window</div>" +
      '<div style="background:#ffffff;padding:8px 10px;border-radius:6px;border:1px solid #d8e2ec;"><strong>Decision / Trace Fidelity:</strong><br/>' +
      strat.fidelity +
      "</div></div>" +
      '<div style="font-size:12.5px;margin-bottom:10px;"><strong>Failure Mode Check:</strong> ' +
      strat.failureMode +
      "</div>" +
      '<div style="background:#ffffff;border-radius:6px;padding:10px 12px;border:1px solid #d8e2ec;font-size:12px;">' +
      "<strong>Execution Trace:</strong>" +
      '<ol style="margin:6px 0 0 18px;padding:0;line-height:1.55;">';

    strat.steps.forEach(function (st) {
      html += "<li>" + st + "</li>";
    });

    html +=
      "</ol></div></div>" +
      '<div style="font-size:11.5px;color:#465a6e;">' +
      "<strong>Parent Context Rot Gauge (" +
      strat.parentPollutionPct +
      "% occupied after step):</strong>" +
      '<div style="height:14px;background:#e9eff5;border-radius:6px;overflow:hidden;border:1px solid #1e4e68;margin-top:4px;">' +
      '<div style="width:' +
      strat.parentPollutionPct +
      "%;height:100%;background:" +
      (strat.parentPollutionPct > 60
        ? "#b43c3c"
        : strat.parentPollutionPct > 35
        ? "#b57c1e"
        : "#1f6f50") +
      ';"></div></div></div></div>';

    mount.innerHTML = html;

    Array.prototype.forEach.call(
      mount.querySelectorAll("button[data-task]"),
      function (btn) {
        btn.addEventListener("click", function () {
          selectedTaskIdx = parseInt(btn.getAttribute("data-task"), 10);
          var rec = tasks[selectedTaskIdx].recommended;
          selectedStratKey = rec === "worktree_plan" ? "inline" : rec;
          render();
        });
      }
    );

    Array.prototype.forEach.call(
      mount.querySelectorAll("button[data-strat]"),
      function (btn) {
        btn.addEventListener("click", function () {
          selectedStratKey = btn.getAttribute("data-strat");
          render();
        });
      }
    );
  }

  render();
})();
