// Package main is the engine behind the "Policy Court" labs in the
// "Demystifying Open Policy Agent" series.
//
// The labs treat a Rego policy as a law book and each JSON input as a case
// brought to court. This file holds everything that does not depend on the
// browser, so the same code runs in two places:
//
//   - main_js.go   compiles it to WebAssembly and exposes it to JavaScript.
//   - main_check.go runs natively (`go run . check ../../_posts`) and verifies
//     every lab in the posts still behaves the way the text says.
//
// What the court returns for each case, beyond the plain OPA answer:
//
//   - verdict:   the value of the query, or "undefined" when no rule matched.
//   - evaluated: policy line numbers OPA looked at while deciding this case.
//   - failed:    lines (with their source text) that were checked and were
//                NOT true. This is the "why was I refused?" transcript.
//   - fired:     rule heads whose body fully succeeded ("this law applied").
//   - laws:      the value of every rule in the package for this case, so the
//                law map can show which laws were true.
//
// All of this comes from OPA's own tracer (topdown.BufferTracer). Nothing is
// guessed by string matching on the policy.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/open-policy-agent/opa/v1/ast"
	"github.com/open-policy-agent/opa/v1/rego"
	"github.com/open-policy-agent/opa/v1/storage/inmem"
	"github.com/open-policy-agent/opa/v1/tester"
	"github.com/open-policy-agent/opa/v1/topdown"
)

// policyFile is the file name every lab policy is parsed under. Tracer
// locations are filtered on it so lines from tests or built-ins never leak
// into the transcript.
const policyFile = "policy.rego"

// courtCase is one entry of a lab's docket: a named input and the ruling the
// "city council" (the lab author) expects. Expect is raw JSON so that true,
// false, a list of violations or the string "undefined" all fit.
type courtCase struct {
	Name   string          `json:"name"`
	Input  json.RawMessage `json:"input"`
	Expect json.RawMessage `json:"expect,omitempty"`
}

// failedLine is a policy line that was checked and did not hold for a case.
type failedLine struct {
	Row  int    `json:"row"`
	Text string `json:"text"`
}

// firedRule is a rule whose body succeeded for a case.
type firedRule struct {
	Row  int    `json:"row"`
	Rule string `json:"rule"`
}

// caseRuling is everything the UI needs to draw one case's trip through court.
type caseRuling struct {
	Name      string         `json:"name"`
	Undefined bool           `json:"undefined,omitempty"`
	Verdict   any            `json:"verdict,omitempty"`
	Error     string         `json:"error,omitempty"`
	Print     string         `json:"print,omitempty"`
	Evaluated []int          `json:"evaluated"`
	Failed    []failedLine   `json:"failed"`
	Fired     []firedRule    `json:"fired"`
	Laws      map[string]any `json:"laws,omitempty"`
}

// courtRequest bundles the inputs of one court session (one Run click).
type courtRequest struct {
	Policy string
	Data   string
	Query  string
	Docket string
}

// courtSession is the reply to a courtRequest. Error is set when the law book
// itself cannot be read (parse or compile error); per-case errors such as a
// conflict between two rules live on each caseRuling instead.
type courtSession struct {
	OK    bool         `json:"ok"`
	Error string       `json:"error,omitempty"`
	Cases []caseRuling `json:"cases,omitempty"`
}

// parseLawBook parses a lab policy with OPA 1.x syntax. Keeping it in one
// place guarantees the court, the law map and the checker read the same AST.
func parseLawBook(src string) (*ast.Module, error) {
	return ast.ParseModuleWithOpts(policyFile, src, ast.ParserOptions{RegoVersion: ast.RegoV1})
}

// parseJSONOrNil turns an optional JSON editor value into Go data. An empty
// editor means "no data", not an error.
func parseJSONOrNil(s string) (any, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, nil
	}
	var v any
	if err := json.Unmarshal([]byte(s), &v); err != nil {
		return nil, err
	}
	return v, nil
}

// Hear runs every case on the docket against the law book and returns one
// ruling per case. It prepares the query once and evaluates it per case, the
// same "prepare once, evaluate many" pattern Part 6 recommends for real apps.
func (r courtRequest) Hear(ctx context.Context) courtSession {
	mod, err := parseLawBook(r.Policy)
	if err != nil {
		return courtSession{Error: err.Error()}
	}
	data, err := parseJSONOrNil(r.Data)
	if err != nil {
		return courtSession{Error: "records (data) are not valid JSON: " + err.Error()}
	}
	var docket []courtCase
	if err := json.Unmarshal([]byte(r.Docket), &docket); err != nil {
		return courtSession{Error: "the docket is not a valid JSON list of cases: " + err.Error()}
	}

	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()

	store := inmem.New()
	if m, ok := data.(map[string]any); ok {
		store = inmem.NewFromObject(m)
	}
	// One printed-output buffer per case; the hook writes to whichever is current.
	var printed bytes.Buffer
	base := []func(*rego.Rego){
		rego.ParsedModule(mod),
		rego.Store(store),
		rego.EnablePrintStatements(true),
		rego.PrintHook(topdown.NewPrintHook(&printed)),
		rego.StrictBuiltinErrors(true),
	}
	query, err := rego.New(append(base, rego.Query(r.Query))...).PrepareForEval(ctx)
	if err != nil {
		return courtSession{Error: err.Error()}
	}
	// A second query reads the whole package so the law map can show the
	// value of every rule. It is cheap: same compiled policy, same input.
	pkgQuery, _ := rego.New(append(base, rego.Query(mod.Package.Path.String()))...).PrepareForEval(ctx)

	out := courtSession{OK: true}
	for _, c := range docket {
		out.Cases = append(out.Cases, r.hearOne(ctx, query, pkgQuery, c, &printed))
	}
	return out
}

// hearOne evaluates a single case with a tracer attached and turns the raw
// trace into the evaluated / failed / fired lists the UI draws.
func (r courtRequest) hearOne(ctx context.Context, query, pkgQuery rego.PreparedEvalQuery, c courtCase, printed *bytes.Buffer) caseRuling {
	ruling := caseRuling{Name: c.Name, Evaluated: []int{}, Failed: []failedLine{}, Fired: []firedRule{}}
	input, err := parseJSONOrNil(string(c.Input))
	if err != nil {
		ruling.Error = "case input is not valid JSON: " + err.Error()
		return ruling
	}
	printed.Reset()
	tracer := topdown.NewBufferTracer()
	opts := []rego.EvalOption{rego.EvalQueryTracer(tracer)}
	if input != nil {
		opts = append(opts, rego.EvalInput(input))
	}
	rs, err := query.Eval(ctx, opts...)
	ruling.Print = printed.String()
	if err != nil {
		ruling.Error = err.Error()
		return ruling
	}
	if len(rs) == 0 || len(rs[0].Expressions) == 0 {
		ruling.Undefined = true
	} else {
		ruling.Verdict = rs[0].Expressions[0].Value
	}
	readTranscript(*tracer, &ruling)

	if pkgRS, err := pkgQuery.Eval(ctx, opts[1:]...); err == nil && len(pkgRS) > 0 {
		if laws, ok := pkgRS[0].Expressions[0].Value.(map[string]any); ok {
			ruling.Laws = laws
		}
	}
	return ruling
}

// readTranscript walks OPA's trace events for one case.
//
//   - Eval on an expression  -> that line was looked at (evaluated).
//   - Fail on an expression  -> that line was checked and did not hold.
//   - Exit on a rule         -> the rule's body succeeded (the law applied).
//
// Lines are de-duplicated: a line inside "some x in list" may be evaluated
// once per element, but the UI only needs to know it was reached.
func readTranscript(events topdown.BufferTracer, ruling *caseRuling) {
	evaluated := map[int]bool{}
	failed := map[int]string{}
	fired := map[int]string{}
	for _, e := range events {
		if e.Location == nil || e.Location.File != policyFile {
			continue
		}
		row := e.Location.Row
		switch node := e.Node.(type) {
		case *ast.Expr:
			if e.Op == topdown.EvalOp {
				evaluated[row] = true
			}
			if e.Op == topdown.FailOp {
				text := strings.TrimSpace(string(e.Location.Text))
				// For "not X", OPA evaluates X in a child query. X failing is
				// what makes the "not" line SUCCEED, so it is not a failed
				// condition. Only report a "not" line when the negation itself
				// failed (node.Negated is true then).
				if strings.HasPrefix(text, "not ") && !node.Negated {
					continue
				}
				failed[row] = text
			}
		case *ast.Rule:
			if e.Op == topdown.ExitOp {
				name := node.Head.Ref().String()
				if node.Default {
					// Say so: a fallback "applying" is not a law granting anything.
					name += " (fallback: no other law applied)"
				}
				fired[row] = name
			}
		}
	}
	for row := range evaluated {
		ruling.Evaluated = append(ruling.Evaluated, row)
	}
	sort.Ints(ruling.Evaluated)
	for row, text := range failed {
		ruling.Failed = append(ruling.Failed, failedLine{Row: row, Text: text})
	}
	sort.Slice(ruling.Failed, func(i, j int) bool { return ruling.Failed[i].Row < ruling.Failed[j].Row })
	for row, name := range fired {
		ruling.Fired = append(ruling.Fired, firedRule{Row: row, Rule: name})
	}
	sort.Slice(ruling.Fired, func(i, j int) bool { return ruling.Fired[i].Row < ruling.Fired[j].Row })
}

// lawNode is one rule name in the law map. Several definitions of the same
// name (Rego's OR) collapse into one node with every line listed.
type lawNode struct {
	Name string `json:"name"`
	Kind string `json:"kind"` // "decision" | "violations" | "function" | "default-only"
	Rows []int  `json:"rows"`
	// HasDefault is true when the law has a "default" fallback, so it can
	// never be undefined. The UI marks laws without one as risky.
	HasDefault bool `json:"has_default"`
}

// lawEdge says "law From reads Source". Source is another law's name,
// "input.<field>" for case facts, or "data.<path>" for public records.
type lawEdge struct {
	From   string `json:"from"`
	Source string `json:"source"`
}

// lawMap is the dependency graph of a law book: which laws exist and what
// each one reads. The UI draws it with a d3 force layout.
type lawMap struct {
	OK      bool      `json:"ok"`
	Error   string    `json:"error,omitempty"`
	Package string    `json:"package,omitempty"`
	Laws    []lawNode `json:"laws,omitempty"`
	Edges   []lawEdge `json:"edges,omitempty"`
}

// mapRequest asks for the law map of one policy.
type mapRequest struct{ Policy string }

// Draw parses the policy and lists its rules and what they depend on. It only
// reads the AST; nothing is evaluated, so it works even for unfinished laws
// that would fail at runtime.
func (m mapRequest) Draw() lawMap {
	mod, err := parseLawBook(m.Policy)
	if err != nil {
		return lawMap{Error: err.Error()}
	}
	nodes := map[string]*lawNode{}
	var order []string
	for _, rule := range mod.Rules {
		name := rule.Head.Ref().String()
		n, seen := nodes[name]
		if !seen {
			n = &lawNode{Name: name, Kind: "decision"}
			nodes[name] = n
			order = append(order, name)
		}
		n.Rows = append(n.Rows, rule.Location.Row)
		switch {
		case rule.Default:
			n.HasDefault = true
		case len(rule.Head.Args) > 0:
			n.Kind = "function"
		case rule.Head.RuleKind() == ast.MultiValue:
			n.Kind = "violations"
		}
	}
	for _, name := range order {
		if n := nodes[name]; n.HasDefault && len(n.Rows) == 1 {
			n.Kind = "default-only"
		}
	}

	edges := map[lawEdge]bool{}
	for _, rule := range mod.Rules {
		from := rule.Head.Ref().String()
		// Refs give us input.* and data.* paths (trimmed to two segments so
		// the graph stays readable).
		ast.WalkRefs(rule, func(ref ast.Ref) bool {
			head := ref[0].Value.String()
			if head == "input" || head == "data" {
				edges[lawEdge{From: from, Source: shortPath(ref)}] = true
			}
			return false
		})
		// Bare variables that match another rule's name are calls to that law
		// (e.g. "allow if { granted; not blocked }").
		ast.WalkVars(rule.Body, func(v ast.Var) bool {
			if other, ok := nodes[string(v)]; ok && other.Name != from {
				edges[lawEdge{From: from, Source: other.Name}] = true
			}
			return false
		})
	}

	out := lawMap{OK: true, Package: mod.Package.Path.String()}
	for _, name := range order {
		out.Laws = append(out.Laws, *nodes[name])
	}
	for e := range edges {
		out.Edges = append(out.Edges, e)
	}
	sort.Slice(out.Edges, func(i, j int) bool {
		return out.Edges[i].From+out.Edges[i].Source < out.Edges[j].From+out.Edges[j].Source
	})
	return out
}

// shortPath renders a ref like input.containers[c].image as "input.containers"
// so many small references to the same fact become one edge.
func shortPath(ref ast.Ref) string {
	parts := []string{ref[0].Value.String()}
	for _, t := range ref[1:] {
		s, ok := t.Value.(ast.String)
		if !ok {
			break
		}
		parts = append(parts, string(s))
		if len(parts) == 2 {
			break
		}
	}
	return strings.Join(parts, ".")
}

// appealRequest runs a test file ("precedents") against the law book.
type appealRequest struct {
	Policy string
	Tests  string
	Data   string
}

// appealResult is one precedent (test rule) and whether the law upholds it.
type appealResult struct {
	Name  string `json:"name"`
	Pass  bool   `json:"pass"`
	Error string `json:"error,omitempty"`
}

// appealSession is the reply to an appealRequest.
type appealSession struct {
	OK    bool           `json:"ok"`
	Error string         `json:"error,omitempty"`
	Tests []appealResult `json:"tests,omitempty"`
}

// Hear runs the test rules with OPA's own tester package, exactly like
// `opa test` does on the command line.
func (a appealRequest) Hear(ctx context.Context) appealSession {
	data, err := parseJSONOrNil(a.Data)
	if err != nil {
		return appealSession{Error: "records (data) are not valid JSON: " + err.Error()}
	}
	modules := map[string]*ast.Module{}
	for name, src := range map[string]string{policyFile: a.Policy, "policy_test.rego": a.Tests} {
		m, err := ast.ParseModuleWithOpts(name, src, ast.ParserOptions{RegoVersion: ast.RegoV1})
		if err != nil {
			return appealSession{Error: err.Error()}
		}
		modules[name] = m
	}
	store := inmem.New()
	if m, ok := data.(map[string]any); ok {
		store = inmem.NewFromObject(m)
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ch, err := tester.NewRunner().SetStore(store).SetModules(modules).RunTests(ctx, nil)
	if err != nil {
		return appealSession{Error: err.Error()}
	}
	out := appealSession{OK: true}
	for r := range ch {
		res := appealResult{Name: r.Name, Pass: r.Pass() && r.Error == nil}
		if r.Error != nil {
			res.Error = r.Error.Error()
		}
		out.Tests = append(out.Tests, res)
	}
	return out
}

// mustJSON encodes a reply for JavaScript. Encoding our own structs cannot
// fail in practice; if it ever does, the UI still gets a readable error.
func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return fmt.Sprintf(`{"ok":false,"error":%q}`, err.Error())
	}
	return string(b)
}
