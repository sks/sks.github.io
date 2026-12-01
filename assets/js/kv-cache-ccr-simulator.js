(function () {
  "use strict";

  var mount = document.getElementById("kv-cache-ccr-sim");
  if (!mount) return;

  var scenarios = {
    naive: {
      label: "Naive Dynamic Tool Shrink + Truncation",
      badgeColor: "#b43c3c",
      bgTint: "#fdf2f2",
      summary:
        "Shrinking Request.Tools mid-run and splicing vector memory into the system prompt changes the prefix hash at byte 0 on every turn. Truncating a 180 KB JSON response to 4 KB loses the error row at index 1,412, forcing 3 blind retry calls.",
      turns: [
        {
          turn: 1,
          action: "Initial alert investigation + list 42 MCP tools",
          toolBytes: "18.4 KB (42 tools)",
          sysBytes: "6.2 KB (base)",
          prefixMatchPct: 0,
          cachedTokens: 0,
          uncachedTokens: 14200,
          effectiveCostUsd: 0.0426,
          ttfbMs: 1450,
          status: "COLD PREFILL (expected on Turn 1)"
        },
        {
          turn: 2,
          action: "Shrink tools to 14 + splice recalled memory into system prompt",
          toolBytes: "6.1 KB (14 tools — MUTATED)",
          sysBytes: "7.8 KB (spliced recall — MUTATED)",
          prefixMatchPct: 0,
          cachedTokens: 0,
          uncachedTokens: 28400,
          effectiveCostUsd: 0.0852,
          ttfbMs: 1920,
          status: "CACHE BUST AT BYTE 0 (tools array changed)"
        },
        {
          turn: 3,
          action: "Pod log query returns 180 KB JSON -> hard-truncated to 4 KB",
          toolBytes: "19.1 KB (+companion tools toggled)",
          sysBytes: "8.1 KB (mutated again)",
          prefixMatchPct: 0,
          cachedTokens: 0,
          uncachedTokens: 39600,
          effectiveCostUsd: 0.1188,
          ttfbMs: 2410,
          status: "CACHE BUST + DATA LOSS ('omitted content not recoverable')"
        },
        {
          turn: 4,
          action: "Agent retries log tool 3x with guessed filters after losing tail error row",
          toolBytes: "19.1 KB",
          sysBytes: "8.4 KB (mutated)",
          prefixMatchPct: 0,
          cachedTokens: 0,
          uncachedTokens: 58900,
          effectiveCostUsd: 0.1767,
          ttfbMs: 3180,
          status: "CACHE BUST + RETRY LOOP (141,100 total billed tokens)"
        }
      ]
    },
    ccr: {
      label: "KV-Stable Prefix + CCR Handle Compaction (Go Runtime + trpc-agent-go)",
      badgeColor: "#1f6f50",
      bgTint: "#e8f3ee",
      summary:
        "Request.Tools stays deterministically sorted and byte-identical across all turns. Ephemeral <memory-context> attaches only to the active turn tail. The 180 KB JSON response compacts to a 3.2 KB head/tail/outlier table plus ⟦ccr:9f4a2c8e⟧, queried in 4 ms via tidwall/gjson.",
      turns: [
        {
          turn: 1,
          action: "Initial alert investigation (canonical sorted 42 tools + cache_control)",
          toolBytes: "18.4 KB (42 tools, sorted)",
          sysBytes: "6.2 KB (immutable)",
          prefixMatchPct: 0,
          cachedTokens: 0,
          uncachedTokens: 14200,
          effectiveCostUsd: 0.0426,
          ttfbMs: 1450,
          status: "COLD PREFILL (writes KV prefix checkpoint)"
        },
        {
          turn: 2,
          action: "Ephemeral <memory-context> injected at tail; prefix 100% reused",
          toolBytes: "18.4 KB (byte-identical)",
          sysBytes: "6.2 KB (byte-identical)",
          prefixMatchPct: 89,
          cachedTokens: 14200,
          uncachedTokens: 1750,
          effectiveCostUsd: 0.0095,
          ttfbMs: 610,
          status: "KV CACHE HIT (89% prefix reused at 90% discount)"
        },
        {
          turn: 3,
          action: "180 KB JSON shaped to 3.2 KB outlier summary + ⟦ccr:9f4a2c8e⟧ handle",
          toolBytes: "18.4 KB (byte-identical)",
          sysBytes: "6.2 KB (byte-identical)",
          prefixMatchPct: 91,
          cachedTokens: 15950,
          uncachedTokens: 1580,
          effectiveCostUsd: 0.0095,
          ttfbMs: 640,
          status: "KV CACHE HIT + 0-LLM JSON SHAPER (error row preserved)"
        },
        {
          turn: 4,
          action: "Agent runs tool_result_query(handle, 'items.#(status==500)') -> exact receipt",
          toolBytes: "18.4 KB (byte-identical)",
          sysBytes: "6.2 KB (byte-identical)",
          prefixMatchPct: 94,
          cachedTokens: 17530,
          uncachedTokens: 1120,
          effectiveCostUsd: 0.0086,
          ttfbMs: 590,
          status: "KV CACHE HIT + EXACT GJSON EXTRACTION (2.6x lower total cost)"
        }
      ]
    }
  };

  var currentMode = "ccr";
  var currentTurnIdx = 3;

  function render() {
    var s = scenarios[currentMode];
    var t = s.turns[currentTurnIdx];
    var totalTokens = s.turns.reduce(function (acc, row) {
      return acc + row.cachedTokens + row.uncachedTokens;
    }, 0);
    var totalCost = s.turns.reduce(function (acc, row) {
      return acc + row.effectiveCostUsd;
    }, 0);
    var avgTtfb = Math.round(
      s.turns.reduce(function (acc, row) {
        return acc + row.ttfbMs;
      }, 0) / s.turns.length
    );

    var html =
      '<div style="border:2px solid #1e4e68;border-radius:12px;background:#fffdf8;padding:18px;margin:22px 0;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#17283c;">' +
      '<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px;">' +
      '<div>' +
      '<strong style="font-size:16px;">Interactive Simulator: KV-Cache Prefix Stability &amp; CCR Compaction</strong>' +
      '<div style="font-size:12.5px;color:#465a6e;">Toggle architecture mode and step through Turns 1–4 to inspect prefix hashes, cached vs. uncached tokens, and TTFB</div>' +
      "</div>" +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      '<button type="button" data-mode="naive" style="cursor:pointer;padding:7px 12px;border-radius:6px;border:1.5px solid #b43c3c;font-weight:700;font-size:12px;background:' +
      (currentMode === "naive" ? "#b43c3c" : "#ffffff") +
      ";color:" +
      (currentMode === "naive" ? "#ffffff" : "#b43c3c") +
      ';">Naive Shrink + Truncate</button>' +
      '<button type="button" data-mode="ccr" style="cursor:pointer;padding:7px 12px;border-radius:6px;border:1.5px solid #1f6f50;font-weight:700;font-size:12px;background:' +
      (currentMode === "ccr" ? "#1f6f50" : "#ffffff") +
      ";color:" +
      (currentMode === "ccr" ? "#ffffff" : "#1f6f50") +
      ';">KV-Stable + CCR Handles</button>' +
      "</div>" +
      "</div>" +
      '<div style="background:' +
      s.bgTint +
      ";border-left:4px solid " +
      s.badgeColor +
      ';padding:10px 14px;border-radius:6px;font-size:13px;margin-bottom:14px;">' +
      "<strong>" +
      s.label +
      ":</strong> " +
      s.summary +
      "</div>" +
      '<div style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;">';

    s.turns.forEach(function (turnRow, idx) {
      var active = idx === currentTurnIdx;
      html +=
        '<button type="button" data-turn="' +
        idx +
        '" style="cursor:pointer;flex:1;min-width:120px;padding:8px 10px;border-radius:6px;border:1.5px solid #1e4e68;background:' +
        (active ? "#1e4e68" : "#f4f8fc") +
        ";color:" +
        (active ? "#ffffff" : "#17283c") +
        ';font-weight:700;font-size:12px;text-align:left;">' +
        "Turn " +
        turnRow.turn +
        '<div style="font-weight:400;font-size:11px;opacity:0.9;margin-top:2px;">Cache hit: ' +
        turnRow.prefixMatchPct +
        "% · TTFB: " +
        turnRow.ttfbMs +
        "ms</div>" +
        "</button>";
    });

    var cachedWidth = Math.round(
      (t.cachedTokens / Math.max(1, t.cachedTokens + t.uncachedTokens)) * 100
    );
    var uncachedWidth = 100 - cachedWidth;

    html +=
      "</div>" +
      '<div style="background:#ffffff;border:1.5px solid #d4e0ec;border-radius:8px;padding:14px;margin-bottom:14px;">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">' +
      '<span style="font-weight:700;font-size:14px;">Turn ' +
      t.turn +
      ": " +
      t.action +
      "</span>" +
      '<span style="background:' +
      s.badgeColor +
      ';color:#ffffff;padding:3px 9px;border-radius:12px;font-size:11px;font-weight:700;">' +
      t.status +
      "</span>" +
      "</div>" +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;font-size:12.5px;margin-top:10px;">' +
      '<div style="background:#f4f8fc;padding:8px 10px;border-radius:6px;"><strong>Request.Tools Prefix:</strong><br/>' +
      t.toolBytes +
      "</div>" +
      '<div style="background:#f4f8fc;padding:8px 10px;border-radius:6px;"><strong>System Prompt Block:</strong><br/>' +
      t.sysBytes +
      "</div>" +
      '<div style="background:#f4f8fc;padding:8px 10px;border-radius:6px;"><strong>Cached / Uncached Tokens:</strong><br/>' +
      t.cachedTokens.toLocaleString() +
      " cached / " +
      t.uncachedTokens.toLocaleString() +
      " new</div>" +
      '<div style="background:#f4f8fc;padding:8px 10px;border-radius:6px;"><strong>Turn Cost &amp; TTFB:</strong><br/>$' +
      t.effectiveCostUsd.toFixed(4) +
      " · " +
      t.ttfbMs +
      " ms</div>" +
      "</div>" +
      '<div style="margin-top:12px;">' +
      '<div style="font-size:11.5px;color:#465a6e;margin-bottom:4px;">Turn Token Breakdown (' +
      cachedWidth +
      "% KV-Cache Reuse vs. " +
      uncachedWidth +
      "% Full-Price Prefill)</div>" +
      '<div style="display:flex;height:18px;border-radius:6px;overflow:hidden;border:1px solid #1e4e68;">' +
      '<div style="width:' +
      cachedWidth +
      '%;background:#1f6f50;color:#ffffff;font-size:10.5px;font-weight:700;display:flex;align-items:center;justify-content:center;">' +
      (cachedWidth > 12 ? cachedWidth + "% Cached (0.1x cost)" : "") +
      "</div>" +
      '<div style="width:' +
      uncachedWidth +
      '%;background:#c05c5c;color:#ffffff;font-size:10.5px;font-weight:700;display:flex;align-items:center;justify-content:center;">' +
      (uncachedWidth > 12 ? uncachedWidth + "% Uncached Prefill (1.0x)" : "") +
      "</div>" +
      "</div>" +
      "</div>" +
      "</div>" +
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;font-size:12.5px;">' +
      '<div style="background:#f4f8fc;border:1px solid #1e4e68;padding:10px;border-radius:8px;"><strong>4-Turn Cumulative Tokens:</strong> ' +
      totalTokens.toLocaleString() +
      "</div>" +
      '<div style="background:#f4f8fc;border:1px solid #1e4e68;padding:10px;border-radius:8px;"><strong>4-Turn Effective Input Cost:</strong> $' +
      totalCost.toFixed(4) +
      "</div>" +
      '<div style="background:#f4f8fc;border:1px solid #1e4e68;padding:10px;border-radius:8px;"><strong>Average Turn TTFB:</strong> ' +
      avgTtfb +
      " ms</div>" +
      "</div>" +
      "</div>";

    mount.innerHTML = html;

    Array.prototype.forEach.call(
      mount.querySelectorAll("button[data-mode]"),
      function (btn) {
        btn.addEventListener("click", function () {
          currentMode = btn.getAttribute("data-mode");
          render();
        });
      }
    );
    Array.prototype.forEach.call(
      mount.querySelectorAll("button[data-turn]"),
      function (btn) {
        btn.addEventListener("click", function () {
          currentTurnIdx = parseInt(btn.getAttribute("data-turn"), 10);
          render();
        });
      }
    );
  }

  render();
})();
