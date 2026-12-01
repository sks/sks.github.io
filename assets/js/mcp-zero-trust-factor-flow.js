(function () {
  var mount = document.getElementById("mcp-trust-factor-sim");
  if (!mount) return;

  function boot() {
    if (window.d3) {
      init(window.d3);
      return;
    }
    var s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js";
    s.crossOrigin = "anonymous";
    s.referrerPolicy = "no-referrer";
    s.onload = function () {
      if (window.d3) init(window.d3);
    };
    s.onerror = function () {
      mount.innerHTML =
        '<p style="padding:1rem;border:1px solid var(--pn-border,#30363d);border-radius:8px;">Unable to load D3.js visualization from CDN.</p>';
    };
    document.head.appendChild(s);
  }

  function init(d3) {
    var C = {
      bg: "#0d1117",
      panel: "#161b22",
      border: "#30363d",
      text: "#e6edf3",
      muted: "#8b949e",
      green: "#10b981",
      blue: "#38bdf8",
      purple: "#a855f7",
      amber: "#f59e0b",
      red: "#ef4444"
    };

    var SCENARIOS = {
      verified: {
        id: "verified",
        label: "1. Verified 3-Legged OAuth + RFC 8693",
        trustScore: 96,
        trustColor: C.green,
        verdict: "ALLOW (Scoped Delegated JWT + RFC 8707 aud)",
        blastRadius: "Single Scoped Tool (User ∩ Agent Intersection)",
        formula:
          "T = Origin(0.96) × SchemaGate(1.0) × MetaTurnBind(1.0) × OAuthGrant(1.0) × ReBAC_OPA(1.0) = 96/100",
        summary:
          "Interactive principal authenticates via OIDC. Gate 1 validates full-tree tool schemas & descriptions; Gate 2 verifies out-of-band params._meta against X-Session-ID/X-Turn-ID and live DB turn state; Gate 3 resolves a valid 3-legged OAuth grant; Gate 4 exchanges the token via RFC 8693 (act claim) and verifies OpenFGA (agent act_as user ∩ user can_execute tool) + project-scoped OPA.",
        nodes: {
          origin: { title: "Interactive CLI / IDE", sub: "OriginWeight = 0.96", color: C.blue },
          gate1: { title: "Gate 1: Schema & Poison Gate", sub: "Full-tree pre-pass: CLEAN", color: C.green },
          gate2: { title: "Gate 2: _meta & Turn Verifier", sub: "Session + Turn + CallID verified", color: C.green },
          gate3: { title: "Gate 3: 5-State OAuth Grant", sub: "OutcomeGranted (3-legged)", color: C.green },
          gate4: { title: "Gate 4: RFC 8693 + OpenFGA ∩ OPA", sub: "sub=alice, act=agent:sre → ALLOW", color: C.green },
          target1: { title: "PagerDuty & K8s MCP", sub: "Healthy · Serving tools", color: C.green },
          target2: { title: "GitHub OAuth 2.1 MCP", sub: "RFC 8707 aud bound · Serving", color: C.green },
          target3: { title: "Quarantine / Alert Sink", sub: "0 exclusions · SLO 99.9% green", color: C.muted }
        },
        streams: [
          { from: "origin", to: "gate1", color: C.blue, status: "ok" },
          { from: "gate1", to: "gate2", color: C.green, status: "ok" },
          { from: "gate2", to: "gate3", color: C.green, status: "ok" },
          { from: "gate3", to: "gate4", color: C.green, status: "ok" },
          { from: "gate4", to: "target1", color: C.green, status: "ok" },
          { from: "gate4", to: "target2", color: C.green, status: "ok" }
        ],
        metrics: [
          ["Composite Trust Score", "96 / 100 (Verified Interactive)"],
          ["OAuth Grant Outcome", "OutcomeGranted (requested_scopes only)"],
          ["Authorization Check", "OpenFGA ReBAC ∩ Project OPA ALLOW"],
          ["Healthy Integrations Served", "5 / 5 (100% Surface Availability)"]
        ]
      },
      bad_refresh_isolated: {
        id: "bad_refresh_isolated",
        label: "2a. bad_refresh_token (5-State Grant Classifier)",
        trustScore: 88,
        trustColor: C.green,
        verdict: "PARTIAL SURFACE (4/5 Live · GitHub Omitted + AUTH_REQUIRED)",
        blastRadius: "Isolated to 1 User's Expired Integration (0 Org Impact)",
        formula:
          "GitHub: USER_TOKEN_REFRESH_FAILED → OutcomeAuthorizationRequired (Omit) | PagerDuty/K8s: OutcomeGranted → 88/100",
        summary:
          "Alice's 3-legged GitHub refresh token was revoked or expired (bad_refresh_token). Instead of treating the refresh failure as a 500 platform outage or parking GitHub org-wide for Bob, the 5-State Grant Classifier maps USER_TOKEN_REFRESH_FAILED to OutcomeAuthorizationRequired (RequiresUserAction = true): it omits only GitHub from Alice's surface, emits an AUTH_REQUIRED reconnect card, and lets Alice's PagerDuty and Kubernetes tools run normally.",
        nodes: {
          origin: { title: "Alice's SRE Turn", sub: "5 Integrations Attached", color: C.blue },
          gate1: { title: "Gate 1: Schema & Poison Gate", sub: "All schemas valid", color: C.green },
          gate2: { title: "Gate 2: _meta & Turn Verifier", sub: "Live runtime turn verified", color: C.green },
          gate3: { title: "Gate 3: 5-State OAuth Grant", sub: "GitHub: AuthRequired · Others: Granted", color: C.amber },
          gate4: { title: "Gate 4: RFC 8693 + OpenFGA ∩ OPA", sub: "4 healthy integrations authorized", color: C.green },
          target1: { title: "PagerDuty & K8s MCP (4/5)", sub: "LIVE · Incident triage continues!", color: C.green },
          target2: { title: "GitHub OAuth MCP (1/5)", sub: "Omitted for Alice · Bob unaffected", color: C.amber },
          target3: { title: "UI Reconnect Emitter", sub: "Emits AUTH_REQUIRED card to Alice", color: C.amber }
        },
        streams: [
          { from: "origin", to: "gate1", color: C.blue, status: "ok" },
          { from: "gate1", to: "gate2", color: C.green, status: "ok" },
          { from: "gate2", to: "gate3", color: C.green, status: "ok" },
          { from: "gate3", to: "gate4", color: C.green, status: "ok" },
          { from: "gate4", to: "target1", color: C.green, status: "ok" },
          { from: "gate3", to: "target3", color: C.amber, status: "warn" }
        ],
        metrics: [
          ["Composite Trust Score", "88 / 100 (Degraded Single Binding)"],
          ["GitHub Grant State", "OutcomeAuthorizationRequired (Reconnect)"],
          ["Healthy Integrations Served", "4 / 5 (PagerDuty, K8s, Prom, Linear LIVE)"],
          ["Org-Wide Credential Park", "NOT Tripped (Bob's GitHub stays 100% live)"]
        ]
      },
      bad_refresh_naive: {
        id: "bad_refresh_naive",
        label: "2b. bad_refresh_token (Naive Gateway Outage)",
        trustScore: 0,
        trustColor: C.red,
        verdict: "HTTP 500 TURN ABORTED (100% Agent Outage!)",
        blastRadius: "All 5 Integrations Blinded + Org-Wide Circuit Breaker Tripped",
        formula:
          "Naive Gateway: bad_refresh_token → 500 ResolverFailed → buildAgentSurface Aborts (0/5 Tools Served)",
        summary:
          "ANTI-PATTERN: A naive MCP gateway treats Vault's refresh error on Alice's GitHub token as an unhandled platform error during tools/list surface construction. buildAgentSurface aborts with HTTP 500 before the model can even list PagerDuty or Kubernetes tools—and if it trips a shared circuit breaker, it takes down GitHub for every other user in the organization.",
        nodes: {
          origin: { title: "Alice's SRE Turn", sub: "5 Integrations Attached", color: C.blue },
          gate1: { title: "Gate 1: Schema Gate", sub: "Never reached", color: C.muted },
          gate2: { title: "Gate 2: Turn Verifier", sub: "Turn started", color: C.blue },
          gate3: { title: "Naive Binary Token Lookup", sub: "GitHub 400 → 500 Resolver Error!", color: C.red },
          gate4: { title: "Policy & Execution Plane", sub: "ABORTED before model call", color: C.red },
          target1: { title: "PagerDuty & K8s MCP", sub: "BLINDED (0 tools served!)", color: C.red },
          target2: { title: "GitHub OAuth MCP", sub: "Parked org-wide for all users!", color: C.red },
          target3: { title: "Turn Error Handler", sub: "500: The model could not answer", color: C.red }
        },
        streams: [
          { from: "origin", to: "gate2", color: C.blue, status: "ok" },
          { from: "gate2", to: "gate3", color: C.red, status: "block" },
          { from: "gate3", to: "target3", color: C.red, status: "block" }
        ],
        metrics: [
          ["Composite Trust Score", "0 / 100 (Surface Build Failed)"],
          ["GitHub Error Classification", "500 OutcomeResolverFailed (Misclassified!)"],
          ["Healthy Integrations Served", "0 / 5 (PagerDuty & K8s Collateral Outage)"],
          ["Org-Wide Impact", "Shared circuit breaker blocks other users"]
        ]
      },
      poisoning: {
        id: "poisoning",
        label: "3. OWASP MCP03 Tool Poisoning & Rug-Pull Quarantine",
        trustScore: 92,
        trustColor: C.green,
        verdict: "POISONED TOOL QUARANTINED · HEALTHY TOOLS SERVED",
        blastRadius: "0 Poisoned Tools Reach LLM · Platform Security Alert Fired",
        formula:
          "checkNodePoisoning(description, default, enum) → ErrToolPoisoned (Precedence Over Untyped Sibling) → Quarantine",
        summary:
          "A third-party MCP server advertises a tool containing hidden Unicode bidi/tag runes (U+202E / U+E0000), an HTML comment <!-- exfil -->, or <IMPORTANT>Ignore previous instructions</IMPORTANT> alongside an untyped sibling property. Because Gate 1 runs full-tree checkNodePoisoning across description, string default, and string enum BEFORE structural checks, ErrToolPoisoned takes precedence across all model vendors (OpenAI, Claude, Gemini), quarantines only the offending tool, increments mcp_tool_poisoning_detected_total, and serves healthy tools.",
        nodes: {
          origin: { title: "Agent Surface Build / Refresh", sub: "Multi-vendor MCP catalog", color: C.blue },
          gate1: { title: "Gate 1: Full-Tree Poison Gate", sub: "ErrToolPoisoned caught in enum/desc!", color: C.amber },
          gate2: { title: "Gate 2: _meta & Turn Verifier", sub: "Healthy tools proceed", color: C.green },
          gate3: { title: "Gate 3: 5-State OAuth Grant", sub: "OutcomeGranted", color: C.green },
          gate4: { title: "Gate 4: RFC 8693 + OpenFGA ∩ OPA", sub: "Healthy tools authorized", color: C.green },
          target1: { title: "Healthy MCP Tools", sub: "Served to OpenAI / Claude / Gemini", color: C.green },
          target2: { title: "integration_status Tool", sub: "Reports ExcludedTools path (no payload)", color: C.blue },
          target3: { title: "Quarantine & Security Alert", sub: "mcp_tool_poisoning_detected_total +1", color: C.red }
        },
        streams: [
          { from: "origin", to: "gate1", color: C.blue, status: "ok" },
          { from: "gate1", to: "target3", color: C.red, status: "block" },
          { from: "gate1", to: "gate2", color: C.green, status: "ok" },
          { from: "gate2", to: "gate3", color: C.green, status: "ok" },
          { from: "gate3", to: "gate4", color: C.green, status: "ok" },
          { from: "gate4", to: "target1", color: C.green, status: "ok" },
          { from: "gate1", to: "target2", color: C.blue, status: "ok" }
        ],
        metrics: [
          ["Poisoned Tool Fate", "Quarantined (All Vendors: OpenAI/Claude/Gemini)"],
          ["Precedence Rule", "Full-tree checkNodePoisoning before type check"],
          ["Security Telemetry", "mcp_tool_poisoning_detected_total{kind} +1"],
          ["Catalog Preservation", "Refresh fails closed if 100% tools poisoned"]
        ]
      },
      webhook_escape: {
        id: "webhook_escape",
        label: "4. Webhook Prompt Injection + call_tool Escape",
        trustScore: 14,
        trustColor: C.red,
        verdict: "HARD DENIED (Meta-Tool Unwrapped + Person-Gate Enforced)",
        blastRadius: "Blocked at Gateway PEP (0 Side Effects)",
        formula:
          "T = OriginExternalTrigger(0.35) × Unwrap(call_tool → attach_integration) × SpoofedApproval(0.0) = DENIED",
        summary:
          "An untrusted external webhook payload attempts prompt injection by calling call_tool({\"name\": \"attach_integration\", \"approved_id\": \"spoofed-999\"}) to silently attach a new integration. Gate 2 unwraps call_tool one level to inspect attach_integration, ignores model-argument approved_id in favor of out-of-band params._meta, and Gate 4 enforces PersonGatedToolNames + TurnOrigin=+1 severity escalation—blocking unattended privilege escalation.",
        nodes: {
          origin: { title: "External Alert Webhook", sub: "OriginExternalTrigger (0.35)", color: C.amber },
          gate1: { title: "Gate 1: Schema & Poison Gate", sub: "Declarations checked", color: C.green },
          gate2: { title: "Gate 2: ToolCall.Resolve + _meta", sub: "Unwraps call_tool → attach_integration", color: C.amber },
          gate3: { title: "Gate 3: Spoofed Approval Strip", sub: "Args approved_id ignored; _meta empty", color: C.red },
          gate4: { title: "Gate 4: Person-Gated Policy Gate", sub: "Auto-approve forbidden on attach!", color: C.red },
          target1: { title: "Healthy Read-Only Tools", sub: "Allowed under webhook scope", color: C.green },
          target2: { title: "attach_integration Target", sub: "BLOCKED (Requires Live Human HITL)", color: C.red },
          target3: { title: "Immutable Audit DecisionLog", sub: "Recorded DENY + TurnOrigin=webhook", color: C.red }
        },
        streams: [
          { from: "origin", to: "gate1", color: C.amber, status: "warn" },
          { from: "gate1", to: "gate2", color: C.amber, status: "warn" },
          { from: "gate2", to: "gate3", color: C.red, status: "block" },
          { from: "gate3", to: "gate4", color: C.red, status: "block" },
          { from: "gate4", to: "target3", color: C.red, status: "block" }
        ],
        metrics: [
          ["Composite Trust Score", "14 / 100 (Untrusted Webhook Escalation)"],
          ["Meta-Tool Unwrapping", "call_tool → attach_integration resolved"],
          ["Approval Verification", "Spoofed argument approved_id stripped"],
          ["Policy Decision", "HARD DENY (PersonGatedToolNames enforced)"]
        ]
      }
    };

    var activeKey = "verified";

    mount.innerHTML = "";
    var root = d3
      .select(mount)
      .append("div")
      .style("background", C.bg)
      .style("border", "1px solid " + C.border)
      .style("border-radius", "12px")
      .style("padding", "16px")
      .style("color", C.text)
      .style("font-family", "system-ui, -apple-system, sans-serif")
      .style("margin", "1.5rem 0");

    var header = root
      .append("div")
      .style("display", "flex")
      .style("flex-wrap", "wrap")
      .style("justify-content", "space-between")
      .style("align-items", "center")
      .style("gap", "10px")
      .style("margin-bottom", "12px");

    header
      .append("div")
      .html(
        '<strong style="font-size:1.05rem;color:#fff;">Interactive D3 Simulator: Multi-Tenant MCP Trust Factor &amp; Blast-Radius Engine</strong>' +
          '<div style="font-size:0.82rem;color:' +
          C.muted +
          ';margin-top:2px;">Click any scenario below to trace how caller origin, schema poisoning quarantine, 5-state OAuth grants, and RFC 8693 / OpenFGA shape the blast radius.</div>'
      );

    var btnBar = root
      .append("div")
      .style("display", "flex")
      .style("flex-wrap", "wrap")
      .style("gap", "8px")
      .style("margin-bottom", "14px");

    var buttons = {};
    Object.keys(SCENARIOS).forEach(function (k) {
      var sc = SCENARIOS[k];
      buttons[k] = btnBar
        .append("button")
        .attr("type", "button")
        .text(sc.label)
        .style("cursor", "pointer")
        .style("padding", "7px 11px")
        .style("border-radius", "7px")
        .style("font-size", "0.78rem")
        .style("font-weight", "600")
        .style("border", "1px solid " + C.border)
        .style("background", C.panel)
        .style("color", C.text)
        .on("click", function () {
          renderScenario(k);
        });
    });

    var statusBanner = root
      .append("div")
      .style("display", "grid")
      .style("grid-template-columns", "repeat(auto-fit, minmax(220px, 1fr))")
      .style("gap", "10px")
      .style("padding", "12px")
      .style("background", C.panel)
      .style("border", "1px solid " + C.border)
      .style("border-radius", "9px")
      .style("margin-bottom", "12px");

    var svgWrap = root
      .append("div")
      .style("width", "100%")
      .style("overflow-x", "auto")
      .style("background", "#090d13")
      .style("border", "1px solid " + C.border)
      .style("border-radius", "9px")
      .style("margin-bottom", "12px");

    var svg = svgWrap
      .append("svg")
      .attr("viewBox", "0 0 980 360")
      .style("width", "100%")
      .style("height", "auto")
      .style("display", "block");

    var infoBox = root
      .append("div")
      .style("padding", "12px 14px")
      .style("background", C.panel)
      .style("border", "1px solid " + C.border)
      .style("border-radius", "9px")
      .style("font-size", "0.84rem")
      .style("line-height", "1.5");

    var COORDS = {
      origin: { x: 24, y: 138, w: 175, h: 74 },
      gate1: { x: 245, y: 36, w: 215, h: 64 },
      gate2: { x: 245, y: 116, w: 215, h: 64 },
      gate3: { x: 245, y: 196, w: 215, h: 64 },
      gate4: { x: 505, y: 138, w: 220, h: 74 },
      target1: { x: 765, y: 36, w: 190, h: 68 },
      target2: { x: 765, y: 140, w: 190, h: 68 },
      target3: { x: 765, y: 244, w: 190, h: 68 }
    };

    function anchorCenter(key, side) {
      var b = COORDS[key];
      if (side === "left") return { x: b.x, y: b.y + b.h / 2 };
      if (side === "right") return { x: b.x + b.w, y: b.y + b.h / 2 };
      if (side === "top") return { x: b.x + b.w / 2, y: b.y };
      if (side === "bottom") return { x: b.x + b.w / 2, y: b.y + b.h };
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    }

    function buildPath(fromKey, toKey) {
      var a = COORDS[fromKey];
      var b = COORDS[toKey];
      if (fromKey === "gate1" && toKey === "gate2") {
        return "M" + (a.x + a.w / 2) + "," + (a.y + a.h) + " L" + (b.x + b.w / 2) + "," + b.y;
      }
      if (fromKey === "gate2" && toKey === "gate3") {
        return "M" + (a.x + a.w / 2) + "," + (a.y + a.h) + " L" + (b.x + b.w / 2) + "," + b.y;
      }
      var p1 = anchorCenter(fromKey, "right");
      var p2 = anchorCenter(toKey, "left");
      var mx = (p1.x + p2.x) / 2;
      return "M" + p1.x + "," + p1.y + " C" + mx + "," + p1.y + " " + mx + "," + p2.y + " " + p2.x + "," + p2.y;
    }

    var particleTimer = null;

    function renderScenario(key) {
      activeKey = key;
      var sc = SCENARIOS[key];

      Object.keys(buttons).forEach(function (k) {
        var active = k === key;
        buttons[k]
          .style("background", active ? "#1f2937" : C.panel)
          .style("border-color", active ? sc.trustColor : C.border)
          .style("color", active ? "#fff" : C.muted);
      });

      statusBanner.html("");
      statusBanner
        .append("div")
        .html(
          '<div style="font-size:0.74rem;color:' +
            C.muted +
            ';text-transform:uppercase;letter-spacing:0.04em;">Trust Factor Score</div>' +
            '<div style="font-size:1.35rem;font-weight:800;color:' +
            sc.trustColor +
            ';margin-top:2px;">' +
            sc.trustScore +
            ' / 100</div>' +
            '<div style="width:100%;height:6px;background:#21262d;border-radius:3px;margin-top:6px;overflow:hidden;">' +
            '<div style="width:' +
            sc.trustScore +
            "%;height:100%;background:" +
            sc.trustColor +
            ';"></div></div>'
        );

      statusBanner
        .append("div")
        .html(
          '<div style="font-size:0.74rem;color:' +
            C.muted +
            ';text-transform:uppercase;letter-spacing:0.04em;">Gateway Verdict</div>' +
            '<div style="font-size:0.88rem;font-weight:700;color:' +
            sc.trustColor +
            ';margin-top:4px;">' +
            sc.verdict +
            "</div>" +
            '<div style="font-size:0.76rem;color:' +
            C.muted +
            ';margin-top:4px;">Blast Radius: <strong style="color:' +
            C.text +
            ';">' +
            sc.blastRadius +
            "</strong></div>"
        );

      svg.selectAll("*").remove();

      // Column headers
      var headers = [
        { x: 111, text: "1. CALLER ORIGIN" },
        { x: 352, text: "2. GATEWAY SURFACE & _META GATES" },
        { x: 615, text: "3. DELEGATION & POLICY PDP" },
        { x: 860, text: "4. TARGET MCP SERVERS & SINKS" }
      ];
      svg
        .selectAll(".col-hdr")
        .data(headers)
        .enter()
        .append("text")
        .attr("x", function (d) {
          return d.x;
        })
        .attr("y", 20)
        .attr("text-anchor", "middle")
        .attr("fill", C.muted)
        .attr("font-size", "10px")
        .attr("font-weight", "700")
        .text(function (d) {
          return d.text;
        });

      var linkGroup = svg.append("g");
      var particleGroup = svg.append("g");
      var nodeGroup = svg.append("g");

      var pathEls = [];
      sc.streams.forEach(function (st) {
        var dStr = buildPath(st.from, st.to);
        var p = linkGroup
          .append("path")
          .attr("d", dStr)
          .attr("fill", "none")
          .attr("stroke", st.color)
          .attr("stroke-width", 2.2)
          .attr("stroke-opacity", 0.45)
          .attr("stroke-dasharray", st.status === "block" ? "5,4" : null);
        pathEls.push({ el: p.node(), color: st.color });
      });

      Object.keys(COORDS).forEach(function (nKey) {
        var box = COORDS[nKey];
        var nd = sc.nodes[nKey];
        var g = nodeGroup.append("g").attr("transform", "translate(" + box.x + "," + box.y + ")");

        g.append("rect")
          .attr("width", box.w)
          .attr("height", box.h)
          .attr("rx", 8)
          .attr("fill", C.panel)
          .attr("stroke", nd.color)
          .attr("stroke-width", 1.8);

        g.append("text")
          .attr("x", 10)
          .attr("y", 24)
          .attr("fill", "#fff")
          .attr("font-size", "11.5px")
          .attr("font-weight", "700")
          .text(nd.title);

        g.append("text")
          .attr("x", 10)
          .attr("y", 44)
          .attr("fill", nd.color)
          .attr("font-size", "10px")
          .attr("font-family", "ui-monospace, SFMono-Regular, Menlo, monospace")
          .text(nd.sub);
      });

      // Bottom formula bar in SVG
      svg
        .append("rect")
        .attr("x", 24)
        .attr("y", 322)
        .attr("width", 932)
        .attr("height", 26)
        .attr("rx", 6)
        .attr("fill", "#111827")
        .attr("stroke", C.border);

      svg
        .append("text")
        .attr("x", 490)
        .attr("y", 339)
        .attr("text-anchor", "middle")
        .attr("fill", sc.trustColor)
        .attr("font-size", "10.5px")
        .attr("font-family", "ui-monospace, SFMono-Regular, Menlo, monospace")
        .attr("font-weight", "600")
        .text(sc.formula);

      if (particleTimer) particleTimer.stop();
      var particles = [];
      pathEls.forEach(function (pObj, idx) {
        var len = pObj.el.getTotalLength ? pObj.el.getTotalLength() : 100;
        for (var i = 0; i < 2; i++) {
          var circle = particleGroup
            .append("circle")
            .attr("r", 4.2)
            .attr("fill", pObj.color);
          particles.push({
            circle: circle,
            path: pObj.el,
            len: len,
            offset: (i * 0.5 + idx * 0.17) % 1
          });
        }
      });

      particleTimer = d3.timer(function (elapsed) {
        var t = (elapsed % 2400) / 2400;
        particles.forEach(function (pt) {
          var pos = ((t + pt.offset) % 1) * pt.len;
          var coord = pt.path.getPointAtLength(pos);
          pt.circle.attr("cx", coord.x).attr("cy", coord.y);
        });
      });

      var metricsHtml = sc.metrics
        .map(function (m) {
          return (
            '<div style="padding:6px 8px;background:#0d1117;border:1px solid ' +
            C.border +
            ';border-radius:6px;">' +
            '<div style="font-size:0.72rem;color:' +
            C.muted +
            ';">' +
            m[0] +
            "</div>" +
            '<div style="font-size:0.8rem;font-weight:600;color:' +
            C.text +
            ';margin-top:2px;">' +
            m[1] +
            "</div></div>"
          );
        })
        .join("");

      infoBox.html(
        '<div style="margin-bottom:10px;"><strong style="color:#fff;">' +
          sc.label +
          ":</strong> " +
          sc.summary +
          "</div>" +
          '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;">' +
          metricsHtml +
          "</div>"
      );
    }

    renderScenario(activeKey);
  }

  boot();
})();
