/*
 * ============================================================================
 *  Policy Court: the interactive game behind "Demystifying Open Policy Agent"
 * ============================================================================
 *
 *  WHAT IT IS
 *  ----------
 *  Every lab treats a Rego policy as a LAW BOOK and every JSON input as a CASE.
 *  The lab author (the "city council") lists cases with the ruling they expect.
 *  The reader amends the law until the court (the real OPA engine, compiled to
 *  WebAssembly) rules the way the council wants. That is test-driven policy
 *  writing, presented as a game.
 *
 *  What makes this different from a plain Rego playground:
 *    1. Many cases are judged at once (a docket), not one input at a time.
 *    2. A d3 "courtroom" animates each case to its verdict lane.
 *    3. A transcript explains WHY: which laws applied and which lines failed.
 *       This comes from OPA's own tracer, not from guessing.
 *    4. The law book editor highlights the lines used for the selected case.
 *    5. A d3 "law map" shows which laws read which facts and records.
 *    6. Stars, ranks and part badges persist in localStorage.
 *
 *  MARKUP CONTRACT (what posts write; keep in sync with main_check.go)
 *  -------------------------------------------------------------------
 *    <div class="opa-lab" markdown="1"
 *         data-id="p1-age-law"            unique id, must be in LABS below
 *         data-title="..."                heading shown on the lab
 *         data-mode="court|appeal"        court = docket of cases,
 *                                         appeal = run *_test.rego precedents
 *         data-roles="policy docket data" order of the fenced code blocks
 *         data-query="data.pkg.rule"      court mode only
 *         data-verdict="citations"        optional: verdict is a set of
 *                                         violation messages, not true/false
 *         data-brief="..."                the council's request (the puzzle)
 *         data-hint="...">                optional hint, costs one star
 *      ```rego  law book ```
 *      ```json  docket: [{"name","input","expect"}] ```
 *      ```json  records (data), optional ```
 *      <details class="opa-lab__solution" data-role="policy">  optional
 *        ```rego  a working answer ```
 *      </details>
 *    </div>
 *
 *  Without JavaScript the lab is ordinary Markdown: readers, search engines
 *  and AI assistants still see the law, the cases and the expected rulings.
 *
 *  ENGINE API (defined in samples/opa-playground-wasm/main_js.go)
 *  --------------------------------------------------------------
 *    opaCourt(policy, data, query, docketJSON) -> JSON {ok, error, cases[]}
 *       case: {name, verdict, undefined, error, print,
 *              evaluated:[row], failed:[{row,text}], fired:[{row,rule}],
 *              laws:{ruleName: value}}
 *    opaLawMap(policy) -> JSON {ok, error, package, laws[], edges[]}
 *    opaAppeal(policy, tests, data) -> JSON {ok, error, tests[{name,pass,error}]}
 *
 *  MAINTENANCE NOTES
 *  -----------------
 *  - Adding a lab: add its id to LABS (section 1) or it won't count toward
 *    stars and badges. Then run `make check` in samples/opa-playground-wasm.
 *  - Bumping OPA: rebuild the engine and change ENGINE_URL (cache busting).
 *  - Comparison rules live in sameRuling() (section 4) and rulingMatches()
 *    in main_check.go. They must agree.
 *  - All colours come from CSS classes (_sass/custom.scss, "Policy Court"),
 *    so dark mode works without touching this file.
 * ============================================================================
 */
(function () {
  "use strict";

  // ==========================================================================
  // 1. Configuration
  // ==========================================================================

  var ENGINE_URL = "/assets/opa/opa-1.23.2.wasm.gz";
  var EXEC_URL = "/assets/opa/wasm_exec.js";
  var D3_URL = "https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js";
  var STORE_KEY = "pn-opa-court:v1";

  /** Every lab in the series, in reading order. Drives stars, badges and the
   *  "next case" link in the career panel. `url` is the post permalink. */
  var LABS = [
    { id: "p1-age-law", part: 1, title: "The age law", url: "/blog/what-is-open-policy-agent-plain-english/" },
    { id: "p1-guardian", part: 1, title: "The guardian amendment", url: "/blog/what-is-open-policy-agent-plain-english/" },
    { id: "p2-and", part: 2, title: "The roller coaster code", url: "/blog/rego-basics-rules-and-or-undefined/" },
    { id: "p2-or", part: 2, title: "Three ways into the museum", url: "/blog/rego-basics-rules-and-or-undefined/" },
    { id: "p2-undefined", part: 2, title: "The legal vacuum", url: "/blog/rego-basics-rules-and-or-undefined/" },
    { id: "p2-conflict", part: 2, title: "Two laws disagree", url: "/blog/rego-basics-rules-and-or-undefined/" },
    { id: "p2-not-trap", part: 2, title: "The loophole", url: "/blog/rego-basics-rules-and-or-undefined/" },
    { id: "p3-some", part: 3, title: "Find one offender", url: "/blog/rego-loops-some-every-deny-messages/" },
    { id: "p3-every", part: 3, title: "Everyone must comply", url: "/blog/rego-loops-some-every-deny-messages/" },
    { id: "p3-citations", part: 3, title: "Write every ticket", url: "/blog/rego-loops-some-every-deny-messages/" },
    { id: "p4-records", part: 4, title: "The public registry", url: "/blog/rego-rbac-input-vs-data/" },
    { id: "p4-supremacy", part: 4, title: "The supremacy clause", url: "/blog/rego-rbac-input-vs-data/" },
    { id: "p5-appeal-bug", part: 5, title: "The overturned ruling", url: "/blog/testing-rego-policies-opa-test/" },
    { id: "p5-precedents", part: 5, title: "A table of precedents", url: "/blog/testing-rego-policies-opa-test/" },
    { id: "p6-building-code", part: 6, title: "The building inspector", url: "/blog/running-opa-server-cli-library/" }
  ];

  /** Ranks by total stars. Each lab is worth up to 3 stars. */
  var RANKS = [
    { min: 0, title: "Curious citizen" },
    { min: 5, title: "Law student" },
    { min: 12, title: "Court clerk" },
    { min: 21, title: "Attorney" },
    { min: 31, title: "Judge" },
    { min: 42, title: "Chief Justice" }
  ];

  /** One badge per part, earned when every lab in that part is solved. */
  var BADGES = {
    1: { icon: "🏛️", name: "Sworn In" },
    2: { icon: "⚖️", name: "Logic of Law" },
    3: { icon: "🚨", name: "Inspector" },
    4: { icon: "📜", name: "Keeper of Records" },
    5: { icon: "🔨", name: "Appeals Judge" },
    6: { icon: "🏗️", name: "Building Inspector" }
  };

  /** Verdict lanes, in the order they are drawn. Any other value (a number,
   *  a string) gets its own "= value" lane after these. */
  var LANES = {
    allowed: "ALLOWED",
    refused: "REFUSED",
    clean: "NO VIOLATIONS",
    cited: "CITED",
    upheld: "UPHELD",
    overturned: "OVERTURNED",
    noruling: "NO RULING (undefined)",
    mistrial: "MISTRIAL (error)"
  };
  var LANE_ORDER = Object.keys(LANES);

  var REDUCED_MOTION = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ==========================================================================
  // 2. Loading the OPA engine and d3 (both lazily, both at most once)
  // ==========================================================================

  var enginePromise = null;
  var d3Promise = null;

  /** Adds a <script> tag and resolves when it loads. */
  function loadScript(src, crossOrigin) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      if (crossOrigin) {
        s.crossOrigin = "anonymous";
        s.referrerPolicy = "no-referrer";
      }
      s.onload = resolve;
      s.onerror = function () { reject(new Error("could not load " + src)); };
      document.head.appendChild(s);
    });
  }

  /** Downloads the gzipped engine and decompresses it in the browser. GitHub
   *  Pages does not reliably gzip .wasm, so we ship it pre-compressed (8 MB
   *  instead of 40 MB). If a server already decoded it, we skip that step. */
  async function fetchEngineBytes() {
    var resp = await fetch(ENGINE_URL);
    if (!resp.ok) throw new Error("engine download failed (HTTP " + resp.status + ")");
    var raw = new Uint8Array(await resp.arrayBuffer());
    if (raw[0] === 0x1f && raw[1] === 0x8b) {
      var stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).arrayBuffer();
    }
    return raw.buffer;
  }

  /** Starts the Go WebAssembly runtime once. main_js.go calls
   *  window.__opaReady() after it has registered opaCourt and friends. */
  function loadEngine() {
    if (enginePromise) return enginePromise;
    enginePromise = (async function () {
      await loadScript(EXEC_URL);
      var go = new window.Go();
      var bytes = await fetchEngineBytes();
      var result = await WebAssembly.instantiate(bytes, go.importObject);
      var ready = new Promise(function (resolve) { window.__opaReady = resolve; });
      go.run(result.instance);
      await ready;
    })();
    // Allow a retry on the next click if the download failed.
    enginePromise.catch(function () { enginePromise = null; });
    return enginePromise;
  }

  /** d3 is optional: without it the courtroom falls back to a plain list. */
  function loadD3() {
    if (window.d3) return Promise.resolve(window.d3);
    if (!d3Promise) {
      d3Promise = loadScript(D3_URL, true).then(function () { return window.d3; });
      d3Promise.catch(function () { d3Promise = null; });
    }
    return d3Promise;
  }

  // ==========================================================================
  // 3. Progress store: stars per lab, kept in localStorage
  // ==========================================================================

  /** Shape: { "<lab id>": { stars: 0-3, solvedAt: ISO string } } */
  var Progress = {
    read: function () {
      try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; }
      catch (e) { return {}; }
    },
    /** Records a solve. Keeps the best star count ever earned. */
    record: function (id, stars) {
      var all = Progress.read();
      var prev = all[id] ? all[id].stars : 0;
      if (stars > prev) all[id] = { stars: stars, solvedAt: new Date().toISOString() };
      try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch (e) { /* private mode */ }
      document.dispatchEvent(new CustomEvent("pn-opa-progress"));
      return Math.max(stars, prev);
    },
    totalStars: function () {
      var all = Progress.read();
      return LABS.reduce(function (n, l) { return n + (all[l.id] ? all[l.id].stars : 0); }, 0);
    },
    rankFor: function (stars) {
      var rank = RANKS[0];
      RANKS.forEach(function (r) { if (stars >= r.min) rank = r; });
      return rank;
    }
  };

  // ==========================================================================
  // 4. Ruling helpers: comparing verdicts and sorting cases into lanes
  // ==========================================================================

  /** JSON with sorted keys AND sorted arrays, so sets compare equal in any
   *  order. Mirrors canonical() in main_check.go. */
  function canonical(v) {
    if (Array.isArray(v)) return "[" + v.map(canonical).sort().join(",") + "]";
    if (v && typeof v === "object") {
      return "{" + Object.keys(v).sort().map(function (k) {
        return JSON.stringify(k) + ":" + canonical(v[k]);
      }).join(",") + "}";
    }
    return JSON.stringify(v);
  }

  /** Did the court rule the way the council expected? */
  function sameRuling(c, expect) {
    if (c.error) return false;
    if (expect === "undefined") return !!c.undefined;
    if (c.undefined) return false;
    return canonical(c.verdict) === canonical(expect);
  }

  /** Which lane a verdict (or an expectation) belongs in. `citations` labs
   *  sort by "any violations?" instead of by exact value. */
  function laneOf(value, isUndefined, isError, citations) {
    if (isError) return "mistrial";
    if (isUndefined || value === "undefined") return "noruling";
    if (citations && Array.isArray(value)) return value.length ? "cited" : "clean";
    if (value === true) return "allowed";
    if (value === false) return "refused";
    return "= " + short(value);
  }

  /** Short human text for any JSON value. */
  function short(v) {
    if (v === undefined) return "undefined";
    var s = typeof v === "string" ? '"' + v + '"' : JSON.stringify(v);
    return s.length > 38 ? s.slice(0, 35) + "…" : s;
  }

  /** Turns OPA error text into a sentence a beginner can act on. The raw
   *  error is always shown underneath, so nothing is hidden. */
  function explainError(msg) {
    if (/conflict/i.test(msg)) return "Two laws gave different answers to the same question, so the court refused to rule. In Rego, a single-value rule may only have one value per case.";
    if (/rego_parse_error/.test(msg)) return "The law book has a typo the court can't read. Check brackets, quotes and the line number below.";
    if (/unsafe/.test(msg)) return "A law uses a name that is never given a value. Every variable must come from input, data, or an earlier line.";
    if (/rego_type_error/.test(msg)) return "A law compares or calls things of the wrong type, such as a number with a string.";
    if (/not valid JSON/.test(msg)) return "One of the JSON boxes is not valid JSON. Look for a missing comma or quote.";
    if (/recursion/.test(msg)) return "A law depends on itself in a loop.";
    return "The court could not finish this case.";
  }

  // ==========================================================================
  // 5. Editors: a textarea with line numbers and per-line highlights
  // ==========================================================================
  //
  // A transparent <textarea> sits exactly on top of a <pre> that paints the
  // line backgrounds. Both use the same font, line height and padding (set in
  // CSS under .pc-ed), so line N of the text lines up with highlight N.

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /**
   * @param {string} label  visible label
   * @param {string} text   starting text
   * @param {string} id     unique DOM id for the textarea (for the label)
   */
  function Editor(label, text, id) {
    this.original = text;
    this.root = el("div", "pc-ed");
    var lab = el("label", "pc-label", label);
    lab.htmlFor = id;
    this.frame = el("div", "pc-ed__frame");
    this.gutter = el("div", "pc-ed__gutter");
    this.gutter.setAttribute("aria-hidden", "true");
    this.layer = el("pre", "pc-ed__layer");
    this.layer.setAttribute("aria-hidden", "true");
    this.area = el("textarea", "pc-ed__area");
    this.area.id = id;
    this.area.value = text;
    this.area.spellcheck = false;
    this.area.setAttribute("autocapitalize", "off");
    this.area.setAttribute("autocomplete", "off");
    this.area.setAttribute("wrap", "off");
    this.frame.appendChild(this.gutter);
    this.frame.appendChild(this.layer);
    this.frame.appendChild(this.area);
    this.root.appendChild(lab);
    this.root.appendChild(this.frame);
    this.marks = {};
    var self = this;
    this.area.addEventListener("input", function () { self.paint(); });
    this.area.addEventListener("scroll", function () {
      self.layer.scrollTop = self.area.scrollTop;
      self.layer.scrollLeft = self.area.scrollLeft;
      self.gutter.scrollTop = self.area.scrollTop;
    });
    this.paint();
  }

  Editor.prototype.value = function () { return this.area.value; };

  Editor.prototype.reset = function () {
    this.area.value = this.original;
    this.marks = {};
    this.paint();
  };

  /** marks: { evaluated: [rows], failed: [rows], fired: [rows] } (1-based) */
  Editor.prototype.setMarks = function (marks) {
    this.marks = marks || {};
    this.paint();
  };

  /** Redraws line numbers, highlights and the editor height. */
  Editor.prototype.paint = function () {
    var lines = this.area.value.split("\n");
    var m = this.marks;
    var has = function (list, row) { return list && list.indexOf(row) !== -1; };
    var gutter = [];
    var layer = [];
    for (var i = 0; i < lines.length; i++) {
      var row = i + 1;
      var cls = "pc-line";
      var glyph = " ";
      if (has(m.fired, row)) { cls += " is-fired"; glyph = "✓"; }
      else if (has(m.failed, row)) { cls += " is-failed"; glyph = "✗"; }
      else if (has(m.evaluated, row)) { cls += " is-eval"; glyph = "•"; }
      gutter.push('<span class="' + cls + '"><b>' + glyph + "</b>" + row + "</span>");
      layer.push('<span class="' + cls + '"> </span>');
    }
    this.gutter.innerHTML = gutter.join("");
    this.layer.innerHTML = layer.join("");
    // Grow with content up to a cap; scroll after that.
    var rows = Math.min(Math.max(lines.length, 3), 26);
    this.frame.style.height = (rows * 20 + 18) + "px";
  };

  // ==========================================================================
  // 6. The courtroom (d3): cases travel from the docket to verdict lanes
  // ==========================================================================

  /**
   * Draws one court session.
   * @param mount   element to draw into
   * @param rows    [{name, lane, expectLane, match, expectText, gotText}]
   * @param onPick  called with the row index when a case is clicked
   * @param animate whether to animate the trip (first run / Run click)
   */
  function drawCourtroom(d3, mount, rows, selected, onPick, animate) {
    var W = 720;
    var caseH = 34;
    var pillH = 24;
    // Lanes: always show the lanes that cases landed in or were expected in.
    var laneKeys = [];
    rows.forEach(function (r) {
      [r.lane, r.expectLane].forEach(function (k) { if (laneKeys.indexOf(k) === -1) laneKeys.push(k); });
    });
    // Known lanes keep LANE_ORDER; "= value" lanes go just before NO RULING
    // and MISTRIAL, so problems always sit at the bottom.
    var valueSlot = LANE_ORDER.indexOf("noruling") - 0.5;
    laneKeys.sort(function (a, b) {
      var ia = LANE_ORDER.indexOf(a), ib = LANE_ORDER.indexOf(b);
      return (ia === -1 ? valueSlot : ia) - (ib === -1 ? valueSlot : ib) || (a < b ? -1 : 1);
    });
    var lanes = laneKeys.map(function (k) {
      var members = rows.filter(function (r) { return r.lane === k; });
      return { key: k, label: LANES[k] || k, members: members, h: 34 + Math.max(members.length, 1) * (pillH + 4) };
    });
    var lanesH = lanes.reduce(function (n, l) { return n + l.h + 10; }, 0);
    // +26 leaves room for the legend line at the bottom.
    var H = Math.max(rows.length * caseH + 40, lanesH + 20, 170) + 26;
    var y = 20;
    lanes.forEach(function (l) { l.y = y; y += l.h + 10; });

    mount.textContent = "";
    var svg = d3.select(mount).append("svg")
      .attr("class", "pc-court")
      .attr("viewBox", "0 0 " + W + " " + H)
      .attr("role", "img")
      .attr("aria-label", "Courtroom: each case travels from the docket to the verdict the court gave");

    // Column titles.
    svg.append("text").attr("class", "pc-court__title").attr("x", 12).attr("y", 12).text("DOCKET (cases)");
    svg.append("text").attr("class", "pc-court__title").attr("x", 360).attr("y", 12).attr("text-anchor", "middle").text("THE COURT");
    svg.append("text").attr("class", "pc-court__title").attr("x", 490).attr("y", 12).text("VERDICTS");

    // Legend. The lane says WHAT the court ruled (allowed, refused...); the
    // tick or cross on each pill says whether that matches what the council
    // wanted. Without this line, "✓ inside REFUSED" reads like a contradiction.
    var legend = svg.append("text").attr("class", "pc-court__legend").attr("x", 12).attr("y", H - 8);
    legend.append("tspan").attr("class", "is-match").text("✓ green");
    legend.append("tspan").text(" = ruled the way the council wanted   ");
    legend.append("tspan").attr("class", "is-miss").text("✗ red");
    legend.append("tspan").text(" = ruled differently. The box a case lands in is the court's verdict.");

    // The bench: where every case is decided.
    var benchY = H / 2;
    var bench = svg.append("g").attr("class", "pc-bench").attr("transform", "translate(360," + benchY + ")");
    bench.append("rect").attr("x", -62).attr("y", -36).attr("width", 124).attr("height", 72).attr("rx", 10);
    bench.append("text").attr("class", "pc-bench__icon").attr("y", -6).attr("text-anchor", "middle").text("⚖️");
    bench.append("text").attr("class", "pc-bench__label").attr("y", 20).attr("text-anchor", "middle").text("OPA judges");

    // Verdict lanes.
    var laneG = svg.selectAll("g.pc-lane").data(lanes).enter().append("g")
      .attr("class", function (l) { return "pc-lane pc-lane--" + (LANES[l.key] ? l.key : "value"); })
      .attr("transform", function (l) { return "translate(490," + l.y + ")"; });
    laneG.append("rect").attr("width", 222).attr("height", function (l) { return l.h; }).attr("rx", 8);
    laneG.append("text").attr("class", "pc-lane__label").attr("x", 10).attr("y", 20).text(function (l) { return l.label; });

    // Case chips on the docket (left).
    rows.forEach(function (r, i) { r.cy = 26 + i * caseH; r.index = i; });
    var chips = svg.selectAll("g.pc-case").data(rows).enter().append("g")
      .attr("class", function (r) { return "pc-case" + (r.index === selected ? " is-selected" : ""); })
      .attr("transform", function (r) { return "translate(12," + r.cy + ")"; })
      .attr("tabindex", 0)
      .attr("role", "button")
      .attr("aria-label", function (r) { return "Case " + r.name + ": " + r.gotText + (r.match ? ", as the council expected" : ", council expected " + r.expectText); })
      .on("click", function (ev, r) { onPick(r.index); })
      .on("keydown", function (ev, r) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onPick(r.index); } });
    chips.append("rect").attr("width", 196).attr("height", caseH - 8).attr("rx", 6);
    var wants = chips.append("text").attr("class", "pc-case__expect").attr("x", 188).attr("y", 17).attr("text-anchor", "end")
      .text(function (r) { return "wants " + (WANT_WORDS[r.expectLane] || r.expectText); });
    var names = chips.append("text").attr("x", 10).attr("y", 17).text(function (r) { return r.name; });
    // Trim each name until it clears its "wants ..." label (measured, because
    // character counts lie for proportional fonts). The full name is in the
    // aria-label and the transcript heading.
    names.each(function (r, i) {
      var room = 178 - wants.nodes()[i].getComputedTextLength() - 8;
      var full = r.name, n = full.length;
      if (!this.getComputedTextLength || room <= 0) return;
      while (n > 1 && this.getComputedTextLength() > room) {
        n--;
        this.textContent = full.slice(0, n) + "…";
      }
    });

    // Where each case lands: a pill inside its lane.
    lanes.forEach(function (l) {
      l.members.forEach(function (r, k) { r.tx = 500; r.ty = l.y + 30 + k * (pillH + 4); });
    });

    // Paths docket -> bench -> lane, drawn faintly so the route is visible.
    var line = d3.line().curve(d3.curveBasis);
    var paths = svg.insert("g", ":first-child").attr("class", "pc-paths").selectAll("path").data(rows).enter().append("path")
      .attr("d", function (r) {
        return line([[208, r.cy + 13], [290, r.cy + 13], [360, benchY], [430, r.ty + 12], [r.tx, r.ty + 12]]);
      });

    // Landed pills. They start hidden and appear when the traveller arrives.
    var pills = svg.selectAll("g.pc-pill").data(rows).enter().append("g")
      .attr("class", function (r) { return "pc-pill " + (r.match ? "is-match" : "is-miss") + (r.index === selected ? " is-selected" : ""); })
      .attr("transform", function (r) { return "translate(" + r.tx + "," + r.ty + ")"; })
      .style("cursor", "pointer")
      .on("click", function (ev, r) { onPick(r.index); });
    pills.append("rect").attr("width", 204).attr("height", pillH).attr("rx", 12);
    pills.append("text").attr("x", 12).attr("y", 16).text(function (r) {
      // Pill text: "✓ <name>" when the ruling is what the council wanted;
      // "✗ <name> · wanted <outcome>" when it is not, using the same words
      // as the lanes ("refused", not "false").
      var mark = r.match ? "✓ " : "✗ ";
      var extra = r.lane.indexOf("= ") === 0 || r.lane === "cited" ? " · " + r.gotText : "";
      if (!r.match) extra += " · wanted " + (WANT_WORDS[r.expectLane] || r.expectText);
      var room = 33 - extra.length - mark.length;
      var label = r.name.length > room ? r.name.slice(0, Math.max(room - 1, 4)) + "…" : r.name;
      var s = mark + label + extra;
      return s.length > 34 ? s.slice(0, 33) + "…" : s;
    });

    if (!animate || REDUCED_MOTION) return;

    // Animation: a dot rides each path, then its pill fades in. Cases leave
    // the docket one after another so the eye can follow them.
    pills.style("opacity", 0);
    var nodes = paths.nodes();
    svg.selectAll("circle.pc-traveller").data(rows).enter().append("circle")
      .attr("class", function (r) { return "pc-traveller " + (r.match ? "is-match" : "is-miss"); })
      .attr("r", 6)
      .transition()
      .delay(function (r) { return r.index * 140; })
      .duration(900)
      .ease(d3.easeCubicInOut)
      .attrTween("transform", function (r) {
        var p = nodes[r.index];
        var len = p.getTotalLength();
        return function (t) {
          var pt = p.getPointAtLength(t * len);
          return "translate(" + pt.x + "," + pt.y + ")";
        };
      })
      .on("end", function (r) {
        d3.select(this).remove();
        pills.filter(function (q) { return q === r; }).transition().duration(220).style("opacity", 1);
        bench.select("text.pc-bench__icon").transition().duration(90).attr("y", -2).transition().duration(90).attr("y", -6);
      });
  }

  /** Plain HTML fallback when d3 can't be loaded. Same information, no art. */
  function drawCourtroomFallback(mount, rows, onPick) {
    mount.textContent = "";
    var list = el("ol", "pc-fallback");
    rows.forEach(function (r, i) {
      var li = el("li", r.match ? "is-match" : "is-miss");
      var b = el("button", "pc-linkbtn", (r.match ? "✓ " : "✗ ") + r.name + ": " + r.gotText + (r.match ? "" : " (wanted " + r.expectText + ")"));
      b.type = "button";
      b.addEventListener("click", function () { onPick(i); });
      li.appendChild(b);
      list.appendChild(li);
    });
    mount.appendChild(list);
  }

  // ==========================================================================
  // 7. The law map (d3 force layout): which law reads which fact or record
  // ==========================================================================

  /**
   * @param map    reply from opaLawMap
   * @param laws   values of every law for the selected case (may be null)
   */
  function drawLawMap(d3, mount, map, laws) {
    mount.textContent = "";
    if (!map || !map.ok) {
      mount.appendChild(el("p", "pc-muted", map ? "The law map needs a law book the court can read: " + map.error : "Loading…"));
      return;
    }
    var W = 720, H = 320;
    var nodes = [];
    var byId = {};
    function add(id, kind, extra) {
      if (byId[id]) return byId[id];
      var n = Object.assign({ id: id, kind: kind }, extra || {});
      byId[id] = n;
      nodes.push(n);
      return n;
    }
    (map.laws || []).forEach(function (l) {
      var value = laws ? laws[l.name] : undefined;
      add(l.name, "law", { lawKind: l.kind, hasDefault: l.has_default, value: value, known: !!laws });
    });
    var links = (map.edges || []).map(function (e) {
      var src = byId[e.source] || add(e.source, e.source.indexOf("input") === 0 ? "input" : "data");
      return { source: src, target: byId[e.from] };
    }).filter(function (l) { return l.target; });

    var svg = d3.select(mount).append("svg").attr("class", "pc-map").attr("viewBox", "0 0 " + W + " " + H)
      .attr("role", "img").attr("aria-label", "Law map: arrows point from the facts and records each law reads to the law");
    svg.append("defs").append("marker").attr("id", "pc-arrow-" + mount.id).attr("viewBox", "0 -4 8 8")
      .attr("refX", 22).attr("refY", 0).attr("markerWidth", 7).attr("markerHeight", 7).attr("orient", "auto")
      .append("path").attr("d", "M0,-4L8,0L0,4").attr("class", "pc-map__arrowhead");

    var link = svg.append("g").selectAll("line").data(links).enter().append("line")
      .attr("class", "pc-map__edge").attr("marker-end", "url(#pc-arrow-" + mount.id + ")");

    var node = svg.append("g").selectAll("g").data(nodes).enter().append("g")
      .attr("class", function (n) {
        var c = "pc-map__node pc-map__node--" + n.kind;
        if (n.kind === "law") {
          c += " is-" + n.lawKind;
          if (n.known && n.lawKind !== "function") c += truthy(n.value) ? " is-true" : n.value === undefined ? " is-undef" : " is-false";
        }
        return c;
      })
      .call(d3.drag()
        .on("start", function (ev, n) { if (!ev.active) sim.alphaTarget(0.3).restart(); n.fx = n.x; n.fy = n.y; })
        .on("drag", function (ev, n) { n.fx = ev.x; n.fy = ev.y; })
        .on("end", function (ev, n) { if (!ev.active) sim.alphaTarget(0); n.fx = null; n.fy = null; }));

    node.each(function (n) {
      var g = d3.select(this);
      if (n.kind === "law") g.append("circle").attr("r", 16);
      else if (n.kind === "input") g.append("rect").attr("x", -12).attr("y", -12).attr("width", 24).attr("height", 24).attr("rx", 4);
      else g.append("path").attr("d", "M0,-15L15,0L0,15L-15,0Z");
      g.append("text").attr("class", "pc-map__icon").attr("text-anchor", "middle").attr("y", 5)
        .text(n.kind === "input" ? "📨" : n.kind === "data" ? "📜" : n.lawKind === "violations" ? "🚨" : n.lawKind === "function" ? "ƒ" : "§");
      var label = n.id;
      // Functions have no single value (they need arguments), so skip them.
      if (n.kind === "law" && n.known && n.lawKind !== "function") label += " = " + short(n.value);
      if (n.kind === "law" && n.lawKind === "decision" && !n.hasDefault) label += "  ⚠ no default";
      g.append("text").attr("class", "pc-map__label").attr("y", 30).attr("text-anchor", "middle").text(label);
    });

    var sim = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(links).distance(110))
      .force("charge", d3.forceManyBody().strength(-380))
      .force("x", d3.forceX(function (n) { return n.kind === "law" ? W * 0.62 : W * 0.22; }).strength(0.18))
      .force("y", d3.forceY(H / 2).strength(0.08))
      .force("collide", d3.forceCollide(40))
      .on("tick", function () {
        nodes.forEach(function (n) { n.x = Math.max(60, Math.min(W - 60, n.x)); n.y = Math.max(24, Math.min(H - 40, n.y)); });
        link.attr("x1", function (l) { return l.source.x; }).attr("y1", function (l) { return l.source.y; })
          .attr("x2", function (l) { return l.target.x; }).attr("y2", function (l) { return l.target.y; });
        node.attr("transform", function (n) { return "translate(" + n.x + "," + n.y + ")"; });
      });
    if (REDUCED_MOTION) { sim.stop(); for (var i = 0; i < 200; i++) sim.tick(); sim.on("tick")(); }
  }

  /** Rego "truthiness" for colouring: false, undefined and empty sets are not true. */
  function truthy(v) {
    if (v === undefined || v === false || v === null) return false;
    if (Array.isArray(v)) return v.length > 0;
    return true;
  }

  // ==========================================================================
  // 8. Celebration (d3 confetti) and the toast message
  // ==========================================================================

  function celebrate(d3, host, message) {
    var toast = el("div", "pc-toast", message);
    toast.setAttribute("role", "status");
    host.appendChild(toast);
    setTimeout(function () { toast.remove(); }, 3200);
    if (!d3 || REDUCED_MOTION) return;
    var w = host.clientWidth, h = Math.min(host.clientHeight, 420);
    var svg = d3.select(host).append("svg").attr("class", "pc-confetti").attr("width", w).attr("height", h);
    var colors = ["#00add8", "#2da44e", "#bf8700", "#cf222e", "#8250df"];
    svg.selectAll("rect").data(d3.range(70)).enter().append("rect")
      .attr("x", function () { return w / 2 + (Math.random() - 0.5) * 80; })
      .attr("y", 40).attr("width", 7).attr("height", 11)
      .attr("fill", function (d) { return colors[d % colors.length]; })
      .transition().duration(function () { return 900 + Math.random() * 900; }).ease(d3.easeCubicOut)
      .attr("x", function () { return Math.random() * w; })
      .attr("y", function () { return h * (0.5 + Math.random() * 0.5); })
      .attr("transform", function () { return "rotate(" + (Math.random() * 360) + ")"; })
      .style("opacity", 0);
    setTimeout(function () { svg.remove(); }, 2000);
  }

  // ==========================================================================
  // 9. The lab controller: wires editors, engine, courtroom, transcript, stars
  // ==========================================================================

  // Short names for the editor tabs; ROLE_LABELS below is the longer caption
  // shown inside each tab's panel.
  var ROLE_TABS = {
    policy: "📖 Law book",
    docket: "📂 Docket",
    data: "📜 Records",
    tests: "🔨 Precedents"
  };

  // ---- Shareable links ----------------------------------------------------
  // A lab's view is encoded in the URL hash so readers can share exactly what
  // they see:  #<lab-id>[/<input tab>][/<result tab>][/case-<case-slug>]
  // e.g. #p4-supremacy/records/transcript/case-bob-edits-his-notes
  // Parts equal to the default (first input tab, courtroom, first case) are
  // left out, so a plain "#p4-supremacy" still works. Input and result tab
  // names never collide, so the parts can be read in any order.
  var ROLE_SLUGS = { policy: "law", docket: "docket", data: "records", tests: "precedents" };
  var TAB_SLUGS = { court: "courtroom", transcript: "transcript", map: "map" };

  /** "Bob edits his notes" -> "bob-edits-his-notes" (stable, URL-safe). */
  function slugify(name) {
    return String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  /** Splits a hash into { id, parts }; parts are lower-cased path pieces. */
  function parseHash(hash) {
    var bits = decodeURIComponent((hash || "").replace(/^#/, "")).split("/");
    return { id: bits[0], parts: bits.slice(1).map(function (b) { return b.toLowerCase(); }) };
  }

  function keyFor(map, slug) {
    return Object.keys(map).filter(function (k) { return map[k] === slug; })[0];
  }

  var ROLE_LABELS = {
    policy: "📖 Law book (Rego policy)",
    docket: "📂 Docket: cases and the ruling the council expects (JSON)",
    data: "📜 Public records (data, JSON)",
    tests: "🔨 Precedents (Rego tests)"
  };

  function Lab(root, index) {
    this.root = root;
    this.index = index;
    this.id = root.dataset.id || "lab-" + index;
    this.mode = root.dataset.mode || "court";
    this.citations = root.dataset.verdict === "citations";
    this.hintUsed = false;
    this.solutionOpened = false;
    this.solved = false;
    this.selected = 0;
    this.session = null;
    this.lawMap = null;
    this.tab = "court";
    this.editorTab = null;   // active input tab (role); set by showEditor
    this.pendingCase = null; // case slug from a link, resolved after the first run
    this.build();
  }

  /** Replaces the Markdown code blocks with the interactive UI. */
  Lab.prototype.build = function () {
    var root = this.root;
    var self = this;
    var blocks = Array.prototype.filter.call(root.children, function (c) {
      return c.matches("div.highlighter-rouge, pre");
    });
    var roles = (root.dataset.roles || "policy docket").split(/\s+/);
    this.solution = root.querySelector("details.opa-lab__solution");
    var leftovers = Array.prototype.filter.call(root.children, function (c) {
      return blocks.indexOf(c) === -1 && c !== self.solution;
    });

    this.editors = {};
    roles.forEach(function (role, i) {
      if (!blocks[i]) return;
      var code = blocks[i].querySelector("code") || blocks[i];
      self.editors[role] = new Editor(ROLE_LABELS[role] || role, code.textContent.replace(/\n$/, ""), "pc-" + self.index + "-" + role);
    });

    root.textContent = "";
    root.classList.add("pc-ready");

    // Header: title, stars, score.
    var head = el("div", "pc-head");
    head.appendChild(el("span", "pc-badge", this.mode === "appeal" ? "Court of appeal" : "Case file"));
    head.appendChild(el("span", "pc-title", root.dataset.title || ""));
    this.starsEl = el("span", "pc-stars");
    head.appendChild(this.starsEl);
    root.appendChild(head);

    if (root.dataset.brief) {
      var brief = el("p", "pc-brief");
      brief.appendChild(el("strong", null, "The council asks: "));
      brief.appendChild(document.createTextNode(root.dataset.brief));
      root.appendChild(brief);
    }

    this.scoreEl = el("div", "pc-score");
    this.scoreEl.innerHTML = '<span class="pc-score__text">Press Run to open court.</span><span class="pc-score__bar"><span></span></span>';
    root.appendChild(this.scoreEl);

    // Editors: one tab per input (law book, docket, records, precedents) so
    // a lab is one compact card instead of a tall stack of code boxes. Only
    // the active editor is shown; the others keep their text and marks.
    var edTabs = el("div", "pc-tabs pc-tabs--editors");
    edTabs.setAttribute("role", "tablist");
    edTabs.setAttribute("aria-label", "Case file inputs");
    var panes = el("div", "pc-panes");
    this.edTabBtns = {};
    roles.forEach(function (role) {
      var ed = self.editors[role];
      if (!ed) return;
      ed.root.classList.add("pc-pane--" + role);
      ed.root.setAttribute("role", "tabpanel");
      panes.appendChild(ed.root);
      ed.area.addEventListener("input", function () { self.schedule(role); });
      var b = button(ROLE_TABS[role] || role, "pc-tab", function () { self.showEditor(role); });
      b.setAttribute("role", "tab");
      self.edTabBtns[role] = b;
      edTabs.appendChild(b);
    });
    root.appendChild(edTabs);
    root.appendChild(panes);
    this.showEditor(roles[0]);

    // Controls.
    var controls = el("div", "pc-controls");
    // Run always shows the courtroom, so the reader sees the cases travel.
    this.runBtn = button("Run ⚖️", "pc-btn pc-btn--run", function () { self.markTab("court"); self.syncUrl(); self.run(true); });
    controls.appendChild(this.runBtn);
    if (root.dataset.hint) {
      this.hintBtn = button("Hint (−1 ★)", "pc-btn", function () { self.showHint(); });
      controls.appendChild(this.hintBtn);
    }
    controls.appendChild(button("Reset", "pc-btn", function () {
      Object.keys(self.editors).forEach(function (r) { self.editors[r].reset(); });
      self.lawMap = null;
      self.run(true);
    }));
    // Copy a link to this exact view (tabs + selected case).
    this.linkBtn = button("🔗 Copy link", "pc-btn pc-btn--link", function () { self.copyLink(); });
    this.linkBtn.title = "Copy a link that opens this case file on the same tabs and case";
    controls.appendChild(this.linkBtn);
    root.appendChild(controls);
    this.hintEl = el("p", "pc-hint");
    this.hintEl.hidden = true;
    root.appendChild(this.hintEl);

    // Result tabs: courtroom, transcript (the "why" for one case) and, in
    // court mode, the law map. Clicking a case in the courtroom opens its
    // transcript; the case picker above the transcript and map switches case.
    var tabs = el("div", "pc-tabs");
    tabs.setAttribute("role", "tablist");
    this.tabBtns = {};
    var tabList = [["court", "Courtroom"], ["transcript", "📝 Transcript"]];
    if (this.mode === "court") tabList.push(["map", "Law map"]);
    tabList.forEach(function (t) {
      var b = button(t[1], "pc-tab", function () { self.switchTab(t[0]); });
      b.setAttribute("role", "tab");
      self.tabBtns[t[0]] = b;
      tabs.appendChild(b);
    });
    root.appendChild(tabs);
    // One framed panel holds the case picker, the stage (courtroom or map)
    // and the transcript; draw() decides which of them are visible.
    var panel = el("div", "pc-result");
    this.picker = el("div", "pc-picker");
    this.picker.setAttribute("aria-label", "Pick a case");
    panel.appendChild(this.picker);
    this.stage = el("div", "pc-stage");
    this.stage.id = "pc-stage-" + this.index;
    panel.appendChild(this.stage);
    this.transcript = el("div", "pc-transcript");
    this.transcript.setAttribute("aria-live", "polite");
    panel.appendChild(this.transcript);
    root.appendChild(panel);

    if (this.solution) {
      // Opening the solution caps this lab at one star.
      this.solution.addEventListener("toggle", function () {
        if (self.solution.open) self.solutionOpened = true;
      });
      root.appendChild(this.solution);
    }
    leftovers.forEach(function (n) { root.appendChild(n); });
    this.switchTab("court");
    this.renderStars();
  };

  function button(text, cls, onClick) {
    var b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }

  Lab.prototype.showHint = function () {
    this.hintUsed = true;
    this.hintEl.hidden = false;
    this.hintEl.textContent = "💡 " + this.root.dataset.hint;
    if (this.hintBtn) this.hintBtn.disabled = true;
  };

  /** Shows one editor tab and hides the others. */
  Lab.prototype.showEditor = function (role, fromLink) {
    var self = this;
    if (!this.editors[role]) return;
    this.editorTab = role;
    Object.keys(this.editors).forEach(function (r) {
      var on = r === role;
      self.editors[r].root.hidden = !on;
      if (self.edTabBtns[r]) {
        self.edTabBtns[r].setAttribute("aria-selected", String(on));
        self.edTabBtns[r].classList.toggle("is-active", on);
      }
    });
    this.editors[role].paint();
    if (!fromLink) this.syncUrl();
  };

  /** Highlights a result tab without redrawing (run() draws next). */
  Lab.prototype.markTab = function (name) {
    var self = this;
    this.tab = name;
    Object.keys(this.tabBtns).forEach(function (k) {
      self.tabBtns[k].setAttribute("aria-selected", String(k === name));
      self.tabBtns[k].classList.toggle("is-active", k === name);
    });
  };

  Lab.prototype.switchTab = function (name) {
    this.markTab(name);
    this.draw(false);
    this.syncUrl();
  };

  /** Selects a case by index and redraws (used by the picker). */
  Lab.prototype.pickCase = function (i) {
    this.selected = i;
    this.draw(false);
    this.syncUrl();
  };

  /** The hash for the current view; defaults are left out (see above). */
  Lab.prototype.linkHash = function () {
    var parts = [this.id];
    var roles = Object.keys(this.editors);
    if (this.editorTab && this.editorTab !== roles[0]) parts.push(ROLE_SLUGS[this.editorTab] || this.editorTab);
    if (this.tab !== "court") parts.push(TAB_SLUGS[this.tab] || this.tab);
    var c = this.session && this.session.ok ? (this.session.cases || [])[this.selected] : null;
    if (c && this.selected > 0) parts.push("case-" + slugify(c.name || "case " + (this.selected + 1)));
    else if (!c && this.pendingCase) parts.push("case-" + this.pendingCase);
    return "#" + parts.join("/");
  };

  /** Keeps the address bar in step with what the reader sees, so copying
   *  the URL from the browser shares the same view. replaceState avoids
   *  filling the back button with every tab click, and does not scroll. */
  Lab.prototype.syncUrl = function () {
    if (!this.applied || !window.history || !history.replaceState) return;
    history.replaceState(null, "", this.linkHash());
  };

  /** Applies a parsed link (tabs now, case once cases exist). */
  Lab.prototype.applyLink = function (parts) {
    var self = this;
    parts.forEach(function (p) {
      var role = keyFor(ROLE_SLUGS, p);
      var tab = keyFor(TAB_SLUGS, p);
      if (role && self.editors[role]) self.showEditor(role, true);
      else if (tab && self.tabBtns[tab]) self.markTab(tab);
      else if (p.indexOf("case-") === 0) self.pendingCase = p.slice(5);
    });
    this.resolvePendingCase();
    this.draw(false);
  };

  /** Turns a case slug from a link into an index once the court has run. */
  Lab.prototype.resolvePendingCase = function () {
    if (!this.pendingCase || !this.session || !this.session.ok) return;
    var want = this.pendingCase;
    var cases = this.session.cases || [];
    for (var i = 0; i < cases.length; i++) {
      if (slugify(cases[i].name || "case " + (i + 1)) === want) { this.selected = i; break; }
    }
    this.pendingCase = null;
  };

  /** Copies the full URL of this view; falls back to selecting it in a
   *  prompt when the clipboard is unavailable (e.g. plain http). */
  Lab.prototype.copyLink = function () {
    var url = location.href.split("#")[0] + this.linkHash();
    var btn = this.linkBtn;
    var done = function (text) {
      btn.textContent = text;
      setTimeout(function () { btn.textContent = "🔗 Copy link"; }, 1800);
    };
    if (window.history && history.replaceState) history.replaceState(null, "", this.linkHash());
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(url).then(function () { done("✓ Link copied"); }, function () {
        window.prompt("Copy this link:", url);
      });
      return;
    }
    window.prompt("Copy this link:", url);
  };

  /** Re-run shortly after typing stops (only once the engine is loaded). */
  Lab.prototype.schedule = function (role) {
    var self = this;
    if (role === "policy") this.lawMap = null;
    if (!window.opaCourt) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(function () { self.run(false); }, 400);
  };

  /** Runs the court (or the appeal) and redraws everything. */
  Lab.prototype.run = async function (animate) {
    if (!window.opaCourt) this.scoreEl.querySelector(".pc-score__text").textContent = "Swearing in the judge: loading the OPA engine (about 8 MB, once per visit)…";
    try {
      await loadEngine();
    } catch (e) {
      this.scoreEl.querySelector(".pc-score__text").textContent = "Could not load the OPA engine (" + e.message + "). You can run this lab with the opa CLI: see the code blocks above.";
      return;
    }
    var v = function (ed) { return ed ? ed.value() : ""; };
    var E = this.editors;
    if (this.mode === "appeal") {
      this.session = toAppealSession(JSON.parse(window.opaAppeal(v(E.policy), v(E.tests), v(E.data))));
    } else {
      this.session = JSON.parse(window.opaCourt(v(E.policy), v(E.data), this.root.dataset.query || "data", v(E.docket)));
      if (!this.lawMap) this.lawMap = JSON.parse(window.opaLawMap(v(E.policy)));
    }
    this.expects = this.mode === "appeal" ? null : safeParse(v(E.docket));
    this.resolvePendingCase();
    if (this.selected >= ((this.session.cases || []).length)) this.selected = 0;
    this.score();
    this.draw(animate);
  };

  /** Appeals are drawn as cases too: each test is a case expected "upheld". */
  function toAppealSession(s) {
    if (!s.ok) return s;
    return {
      ok: true,
      cases: (s.tests || []).map(function (t) {
        return { name: t.name.replace(/^test_/, ""), verdict: t.pass ? "upheld" : "overturned", error: t.error, appeal: true,
          evaluated: [], failed: [], fired: [] };
      })
    };
  }

  function citationCount(n) { return n === 0 ? "no citations" : n === 1 ? "1 citation" : n + " citations"; }

  /** Short words for the "wants ..." label on each docket chip. */
  var WANT_WORDS = { allowed: "allowed", refused: "refused", clean: "clean", cited: "cited",
    upheld: "upheld", overturned: "overturned", noruling: "no ruling", mistrial: "mistrial" };

  function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }

  /** Builds the rows the courtroom draws: verdict lane, expected lane, match. */
  Lab.prototype.rows = function () {
    var self = this;
    var cases = (this.session && this.session.cases) || [];
    return cases.map(function (c, i) {
      if (c.appeal) {
        var ok = c.verdict === "upheld";
        return { name: c.name, lane: ok ? "upheld" : "overturned", expectLane: "upheld", match: ok,
          gotText: ok ? "upheld" : "overturned", expectText: "upheld" };
      }
      var exp = self.expects && self.expects[i] ? self.expects[i].expect : undefined;
      var gotText = c.error ? "mistrial" : c.undefined ? "undefined" : short(c.verdict);
      var expectText = short(exp);
      // Citation lists are long; pills and the docket show counts instead.
      if (self.citations) {
        if (!c.error && Array.isArray(c.verdict)) gotText = citationCount(c.verdict.length);
        if (Array.isArray(exp)) expectText = citationCount(exp.length);
      }
      return {
        name: c.name || "case " + (i + 1),
        lane: laneOf(c.verdict, c.undefined, !!c.error, self.citations),
        expectLane: laneOf(exp, exp === "undefined", false, self.citations),
        match: sameRuling(c, exp),
        gotText: gotText,
        expectText: expectText,
        expect: exp
      };
    });
  };

  /** Updates the scoreboard and awards stars on the first full match. */
  Lab.prototype.score = function () {
    var text = this.scoreEl.querySelector(".pc-score__text");
    var bar = this.scoreEl.querySelector(".pc-score__bar span");
    if (!this.session.ok) {
      text.textContent = "⚠️ " + explainError(this.session.error);
      bar.style.width = "0%";
      this.scoreEl.classList.remove("is-solved");
      return;
    }
    var rows = this.rows();
    var hits = rows.filter(function (r) { return r.match; }).length;
    var noun = this.mode === "appeal" ? "precedents upheld" : "rulings match what the council wants";
    text.textContent = hits + " of " + rows.length + " " + noun + (hits === rows.length && rows.length ? ". Case closed! 🎉" : ".");
    bar.style.width = (rows.length ? (100 * hits / rows.length) : 0) + "%";
    var nowSolved = rows.length > 0 && hits === rows.length;
    this.scoreEl.classList.toggle("is-solved", nowSolved);
    if (nowSolved && !this.solved && this.hasStarted) {
      var stars = this.solutionOpened ? 1 : this.hintUsed ? 2 : 3;
      var best = Progress.record(this.id, stars);
      var total = Progress.totalStars();
      this.renderStars(best);
      celebrate(window.d3, this.root, "Case closed! " + "★".repeat(stars) + "☆".repeat(3 - stars) + "  ·  Rank: " + Progress.rankFor(total).title);
    }
    this.solved = nowSolved;
    // The first run only sets the scene; stars are earned by changing the law.
    this.hasStarted = true;
  };

  Lab.prototype.renderStars = function (best) {
    var rec = Progress.read()[this.id];
    var n = best != null ? best : rec ? rec.stars : 0;
    this.starsEl.textContent = "★".repeat(n) + "☆".repeat(3 - n);
    this.starsEl.setAttribute("aria-label", n + " of 3 stars earned");
  };

  /** Draws the active tab and the transcript for the selected case. */
  Lab.prototype.draw = function (animate) {
    if (!this.session) {
      this.stage.textContent = "";
      this.stage.appendChild(el("p", "pc-muted", "The court opens when you scroll here or press Run."));
      return;
    }
    var self = this;
    // Clicking a case in the courtroom opens its transcript.
    var pick = function (i) { self.selected = i; self.switchTab("transcript"); };
    var rows = this.session.ok ? this.rows() : [];
    var d3 = window.d3;
    var showStage = this.tab !== "transcript" || !this.session.ok;
    this.stage.hidden = !showStage;
    this.transcript.hidden = this.tab !== "transcript";
    this.renderPicker(rows);
    if (!showStage) {
      // Transcript tab: nothing to draw on the stage.
    } else if (!this.session.ok) {
      this.stage.textContent = "";
      var p = el("p", "pc-error");
      p.textContent = this.session.error;
      this.stage.appendChild(p);
    } else if (this.tab === "map") {
      var c = (this.session.cases || [])[this.selected];
      if (d3) drawLawMap(d3, this.stage, this.lawMap, c && c.laws);
      else this.stage.textContent = "The law map needs d3, which could not be loaded.";
    } else if (d3) {
      drawCourtroom(d3, this.stage, rows, this.selected, pick, animate);
    } else {
      drawCourtroomFallback(this.stage, rows, pick);
    }
    this.renderTranscript(rows);
  };

  /** Case chips above the transcript and the law map, so the reader can
   *  switch case without going back to the courtroom. Hidden on the
   *  courtroom tab, where the docket itself is clickable. */
  Lab.prototype.renderPicker = function (rows) {
    var self = this;
    var p = this.picker;
    p.textContent = "";
    p.hidden = this.tab === "court" || !rows.length;
    if (p.hidden) return;
    p.appendChild(el("span", "pc-picker__label", "Case:"));
    rows.forEach(function (r, i) {
      var b = button((r.match ? "✓ " : "✗ ") + r.name, "pc-chip " + (r.match ? "is-match" : "is-miss"), function () {
        self.pickCase(i);
      });
      b.setAttribute("aria-pressed", String(i === self.selected));
      if (i === self.selected) b.classList.add("is-selected");
      p.appendChild(b);
    });
  };

  /** The transcript: the "why" for the selected case, in plain words. It
   *  also paints the law book so the reader sees the lines involved. */
  Lab.prototype.renderTranscript = function (rows) {
    var t = this.transcript;
    t.textContent = "";
    var policy = this.editors.policy;
    var c = this.session.ok ? (this.session.cases || [])[this.selected] : null;
    if (!c) { if (policy) policy.setMarks({}); return; }
    var r = rows[this.selected];
    policy.setMarks({
      evaluated: c.evaluated,
      failed: (c.failed || []).map(function (f) { return f.row; }),
      fired: (c.fired || []).map(function (f) { return f.row; })
    });

    t.appendChild(el("h4", "pc-transcript__title", "📝 Court transcript: " + r.name));
    var dl = el("dl", "pc-facts");
    addFact(dl, "Verdict", r.gotText);
    if (!c.appeal) addFact(dl, "The council wanted", r.expectText + (r.match ? "  ✓" : "  ✗"));
    t.appendChild(dl);

    if (c.error) {
      t.appendChild(el("p", "pc-error", "⚠️ " + explainError(c.error)));
      t.appendChild(el("pre", "pc-raw", c.error));
      return;
    }
    if (c.appeal) return;

    if (this.citations && Array.isArray(c.verdict) && c.verdict.length) {
      var tickets = el("div", "pc-tickets");
      c.verdict.forEach(function (msg) {
        var tk = el("div", "pc-ticket");
        tk.appendChild(el("span", "pc-ticket__label", "CITATION"));
        tk.appendChild(el("span", null, String(msg)));
        tickets.appendChild(tk);
      });
      t.appendChild(tickets);
    }
    // Citation labs: say exactly which tickets are missing or unexpected, so
    // a near miss (a typo in the message) is easy to spot.
    if (this.citations && Array.isArray(c.verdict) && Array.isArray(r.expect)) {
      var got = c.verdict.map(String), want = r.expect.map(String);
      var missing = want.filter(function (m) { return got.indexOf(m) === -1; });
      var extra = got.filter(function (m) { return want.indexOf(m) === -1; });
      if (missing.length) t.appendChild(list("✗ Citations the council expected but the law did not write", missing, "is-failed"));
      if (extra.length) t.appendChild(list("✗ Citations the council did not expect", extra, "is-failed"));
    }
    var fired = c.fired || [];
    var failed = c.failed || [];
    t.appendChild(list("✓ Laws that applied (their conditions all held)", fired.map(function (f) {
      return "line " + f.row + ": " + f.rule;
    }), "is-fired"));
    t.appendChild(list("✗ Conditions that did not hold", failed.map(function (f) {
      return "line " + f.row + ": " + f.text;
    }), "is-failed"));
    if (c.undefined) t.appendChild(el("p", "pc-note", "No law gave an answer and there is no default, so the court has no ruling. Your app must decide what \"no answer\" means. Add a default to make it explicit."));
    if (c.print) t.appendChild(el("pre", "pc-raw", "print() output:\n" + c.print));
    t.appendChild(el("p", "pc-muted", "Tip: pick another case above. Highlighted lines in the law book: green = law applied, red = condition failed, blue = looked at."));
  };

  function addFact(dl, k, v) {
    dl.appendChild(el("dt", null, k));
    dl.appendChild(el("dd", null, v));
  }

  function list(title, items, cls) {
    var wrap = el("div", "pc-list " + cls);
    wrap.appendChild(el("p", "pc-list__title", title));
    if (!items.length) { wrap.appendChild(el("p", "pc-muted", "none")); return wrap; }
    var ul = el("ul");
    items.forEach(function (s) { ul.appendChild(el("li", null, s)); });
    wrap.appendChild(ul);
    return wrap;
  }

  // ==========================================================================
  // 10. Career panel: rank, star ring (d3), part badges, next case
  // ==========================================================================
  //
  // Any element <div class="opa-career"></div> becomes this panel. It
  // updates live when a lab is solved (the "pn-opa-progress" event).

  function renderCareer(mount) {
    var all = Progress.read();
    var total = Progress.totalStars();
    var max = LABS.length * 3;
    var rank = Progress.rankFor(total);
    var next = RANKS.filter(function (r) { return r.min > total; })[0];
    var nextLab = LABS.filter(function (l) { return !all[l.id]; })[0];

    mount.textContent = "";
    mount.classList.add("pc-career");
    var ring = el("div", "pc-career__ring");
    mount.appendChild(ring);
    var info = el("div", "pc-career__info");
    info.appendChild(el("p", "pc-career__rank", rank.title));
    info.appendChild(el("p", "pc-career__stars", total + " / " + max + " ★ earned across the series" +
      (next ? " · " + (next.min - total) + " more to become " + next.title : " · top rank reached")));
    var badges = el("div", "pc-career__badges");
    Object.keys(BADGES).forEach(function (part) {
      var labs = LABS.filter(function (l) { return String(l.part) === part; });
      var earned = labs.every(function (l) { return all[l.id]; });
      var b = el("span", "pc-badge-pill" + (earned ? " is-earned" : ""), BADGES[part].icon + " " + BADGES[part].name);
      b.title = earned ? "Earned: you closed every case in Part " + part : "Close every case in Part " + part + " to earn this";
      badges.appendChild(b);
    });
    info.appendChild(badges);
    if (nextLab) {
      var a = el("a", "pc-career__next", "Next open case: " + nextLab.title + " (Part " + nextLab.part + ") →");
      a.href = nextLab.url + "#" + nextLab.id;
      info.appendChild(a);
    }
    mount.appendChild(info);

    loadD3().then(function (d3) {
      var size = 92, r = 40;
      var svg = d3.select(ring).append("svg").attr("viewBox", "0 0 " + size + " " + size).attr("width", size).attr("height", size)
        .attr("role", "img").attr("aria-label", total + " of " + max + " stars");
      var g = svg.append("g").attr("transform", "translate(" + size / 2 + "," + size / 2 + ")");
      var arc = d3.arc().innerRadius(r - 9).outerRadius(r).startAngle(0);
      g.append("path").attr("class", "pc-ring__track").attr("d", arc({ endAngle: 2 * Math.PI }));
      g.append("path").attr("class", "pc-ring__fill").attr("d", arc({ endAngle: 2 * Math.PI * (total / max) }));
      g.append("text").attr("text-anchor", "middle").attr("y", 6).attr("class", "pc-ring__text").text("★ " + total);
    }).catch(function () { ring.textContent = "★ " + total; });
  }

  // ==========================================================================
  // 11. Boot: build labs, open court when a lab scrolls into view
  // ==========================================================================

  // ==========================================================================
  // 11b. Casebook: one tabbed widget holding every case file in a post
  // ==========================================================================
  //
  // A post with several labs would otherwise be a long scroll of tall cards.
  // The casebook holds all of them, one tab each. Every lab's original spot
  // (next to the prose that explains it) becomes a "slot" with a one-line
  // card. The casebook sits in ONE slot at a time: "Open here" on a card
  // moves the casebook to that spot, so a case always opens beside its own
  // explanation instead of far up the page. Each tab has a link: "#<lab-id>"
  // (plus the lab's own view parts, see Shareable links); following a link
  // also moves the casebook to that lab's spot.

  function Casebook(labs, opts) {
    var self = this;
    this.labs = labs;
    this.canAutoRun = opts.canAutoRun;
    this.active = null;
    this.root = el("section", "pc-casebook");
    this.root.setAttribute("aria-label", "Case files in this part");
    var head = el("div", "pc-casebook__head");
    head.appendChild(el("span", "pc-casebook__title", "Case files in this part · " + labs.length));
    this.root.appendChild(head);
    this.tabs = el("div", "pc-casebook__tabs");
    this.tabs.setAttribute("role", "tablist");
    this.root.appendChild(this.tabs);
    this.body = el("div", "pc-casebook__body");
    this.root.appendChild(this.body);
    this.refs = [];
    this.slot = -1;

    this.btns = labs.map(function (lab, i) {
      var b = el("button", "pc-casebook__tab");
      b.type = "button";
      b.setAttribute("role", "tab");
      b.id = "pc-cb-tab-" + lab.id;
      // A tab click also moves the box to that case's spot in the article,
      // pinned to the same place on screen, so the text around the box is
      // always the text about the open case.
      b.addEventListener("click", function () { self.switchTo(lab); });
      // Arrow keys move between tabs, as screen-reader users expect.
      b.addEventListener("keydown", function (ev) {
        var step = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        ev.preventDefault();
        var next = labs[(i + step + labs.length) % labs.length];
        self.switchTo(next);
        self.btns[labs.indexOf(next)].focus({ preventScroll: true });
      });
      self.tabs.appendChild(b);

      // Leave a slot card where the lab used to be, then move the lab into
      // the casebook. The card is hidden while the casebook sits in its slot.
      var ref = el("div", "pc-casefile-ref");
      ref.appendChild(el("span", "pc-casefile-ref__icon", "📁"));
      var txt = el("span", "pc-casefile-ref__text");
      txt.appendChild(el("span", "pc-casefile-ref__kicker", "Case file " + (i + 1) + " of " + labs.length));
      txt.appendChild(el("strong", "pc-casefile-ref__title", lab.root.dataset.title || lab.id));
      ref.appendChild(txt);
      ref.appendChild(button("Open here", "pc-btn pc-btn--run", function () {
        self.openHere(lab, { sync: true });
      }));
      lab.root.parentNode.insertBefore(ref, lab.root);
      self.refs.push(ref);
      lab.root.setAttribute("role", "tabpanel");
      lab.root.setAttribute("aria-labelledby", b.id);
      lab.casebook = self;
      self.body.appendChild(lab.root);
      return b;
    });
    this.renderTabs();
    this.moveTo(0);
    this.select(labs[0], {});
  }

  /** Puts the casebook in slot i (just after that lab's card, which is then
   *  hidden) and shows the card of the slot it left. */
  Casebook.prototype.moveTo = function (i) {
    if (i === this.slot) return;
    if (this.slot >= 0) this.refs[this.slot].hidden = false;
    this.refs[i].hidden = true;
    this.refs[i].parentNode.insertBefore(this.root, this.refs[i].nextSibling);
    this.slot = i;
  };

  /** Tab switch: move the box to the lab's slot while keeping the box's
   *  top edge where it is on screen (the article scrolls underneath). */
  Casebook.prototype.switchTo = function (lab) {
    var before = this.root.getBoundingClientRect().top;
    this.moveTo(this.labs.indexOf(lab));
    window.scrollBy(0, this.root.getBoundingClientRect().top - before);
    this.select(lab, { sync: true });
  };

  /** "Open here": move the casebook to this lab's spot and show its tab,
   *  without the page jumping. Moving the box out of a slot higher up the
   *  page would shift everything below it, so we pin the card's on-screen
   *  position and restore it after the move. */
  Casebook.prototype.openHere = function (lab, opts) {
    var i = this.labs.indexOf(lab);
    var anchor = this.refs[i];
    var before = anchor.getBoundingClientRect().top;
    this.moveTo(i);
    window.scrollBy(0, this.root.getBoundingClientRect().top - before);
    this.visible = true; // the reader is looking at it, so open court
    this.select(lab, opts || {});
    var tab = this.btns[i];
    if (tab) tab.focus({ preventScroll: true });
  };

  /** Tab labels: number, title and the stars earned so far. */
  Casebook.prototype.renderTabs = function () {
    var all = Progress.read();
    var self = this;
    this.labs.forEach(function (lab, i) {
      var n = all[lab.id] ? all[lab.id].stars : 0;
      var b = self.btns[i];
      b.textContent = "";
      b.appendChild(el("span", "pc-casebook__num", String(i + 1)));
      b.appendChild(el("span", "pc-casebook__name", lab.root.dataset.title || lab.id));
      // Stars only once earned; empty stars on every tab are just noise.
      if (n) b.appendChild(el("span", "pc-casebook__stars", "★".repeat(n) + "☆".repeat(3 - n)));
      b.classList.toggle("is-solved", n > 0);
      b.setAttribute("aria-label", (i + 1) + ". " + (lab.root.dataset.title || lab.id) + ", " + n + " of 3 stars");
      var ref = self.refs[i];
      if (ref) {
        var old = ref.querySelector(".pc-casebook__stars");
        if (old) old.remove();
        if (n) ref.querySelector(".pc-casefile-ref__text").appendChild(el("span", "pc-casebook__stars", "★".repeat(n) + "☆".repeat(3 - n)));
      }
    });
  };

  /** Shows one case file. opts.sync writes its link to the address bar;
   *  the court opens for it if it hasn't yet, once the casebook has been
   *  scrolled into view (and auto-run is allowed). */
  Casebook.prototype.select = function (lab, opts) {
    this.active = lab;
    var self = this;
    this.labs.forEach(function (l, i) {
      var on = l === lab;
      l.root.hidden = !on;
      self.btns[i].setAttribute("aria-selected", String(on));
      self.btns[i].tabIndex = on ? 0 : -1;
      self.btns[i].classList.toggle("is-active", on);
    });
    // Keep the active tab visible in the (horizontally scrolling) tab strip.
    var btn = this.btns[this.labs.indexOf(lab)];
    var strip = this.tabs.getBoundingClientRect(), r = btn.getBoundingClientRect();
    if (r.left < strip.left || r.right > strip.right) this.tabs.scrollLeft += r.left - strip.left - 24;
    if (!lab.session && this.visible && this.canAutoRun) lab.run(true);
    else lab.draw(false);
    if (opts.sync) lab.syncUrl();
  };

  function init() {
    var labs = Array.prototype.map.call(document.querySelectorAll(".opa-lab"), function (root, i) {
      if (root.dataset.id) root.id = root.dataset.id; // makes "#p1-age-law" links work
      return new Lab(root, i);
    });
    var saveData = navigator.connection && navigator.connection.saveData;
    var canAutoRun = "IntersectionObserver" in window && !saveData && typeof DecompressionStream !== "undefined";
    // Two or more labs in a post: put them in one tabbed casebook.
    var casebook = labs.length >= 2 ? new Casebook(labs, { canAutoRun: canAutoRun }) : null;
    var careers = document.querySelectorAll(".opa-career");
    Array.prototype.forEach.call(careers, renderCareer);
    document.addEventListener("pn-opa-progress", function () {
      Array.prototype.forEach.call(careers, renderCareer);
      if (casebook) casebook.renderTabs();
    });
    if (!labs.length) return;

    // Open the view a shared link asks for, then scroll to that lab (the
    // browser can't, because "#lab/tab" is not an element id). Labs only
    // write to the URL after this, so loading a link never rewrites it.
    var applyHash = function (scroll) {
      var h = parseHash(location.hash);
      var lab = labs.filter(function (l) { return l.id === h.id; })[0];
      if (!lab) return;
      if (lab.casebook) {
        lab.casebook.moveTo(lab.casebook.labs.indexOf(lab));
        lab.casebook.select(lab, {});
      }
      lab.applyLink(h.parts);
      // The browser can't scroll to "#lab/tab", nor to a lab that was hidden
      // in the casebook when it tried, so always scroll here.
      if (scroll) (lab.casebook ? lab.casebook.root : lab.root).scrollIntoView({ block: "start" });
    };
    applyHash(true);
    labs.forEach(function (l) { l.applied = true; });
    window.addEventListener("hashchange", function () { applyHash(true); });

    loadD3().then(function () { labs.forEach(function (l) { l.draw(false); }); }).catch(function () { /* fallback list */ });

    // Auto-open court when a lab is near the viewport, unless the reader asked
    // to save data or the browser can't decompress the engine.
    if (!canAutoRun) return;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        if (casebook && e.target === casebook.root) {
          // From now on, switching tabs opens court for that case file.
          casebook.visible = true;
          if (!casebook.active.session) casebook.active.run(true);
          return;
        }
        var lab = labs.filter(function (l) { return l.root === e.target; })[0];
        if (lab) lab.run(true);
      });
    }, { rootMargin: "150px" });
    if (casebook) io.observe(casebook.root);
    else labs.forEach(function (l) { io.observe(l.root); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
