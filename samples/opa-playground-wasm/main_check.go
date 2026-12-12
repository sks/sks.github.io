//go:build !(js && wasm)

package main

// main_check.go is the native (non-browser) entry point, used by maintainers
// and CI to prove every Policy Court lab in the posts still works:
//
//	go run . check ../../_posts
//
// For each <div class="opa-lab"> it finds, it:
//
//  1. runs the starting law against the docket and reports how many cases
//     already get the ruling the council expects (usually not all: that gap
//     is the puzzle), and
//  2. if the lab has a <details class="opa-lab__solution"> block, swaps that
//     block in and requires EVERY case to match. A failing solution exits 1.
//
// The parsing rules here mirror assets/js/policy-court.js. If you change the
// lab markup, change both.

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

var (
	labRe      = regexp.MustCompile(`(?s)<div class="opa-lab"(.*?)>\n(.*?)\n</div>`)
	attrRe     = regexp.MustCompile(`data-([a-z-]+)=(?:"([^"]*)"|'([^']*)')`)
	fenceRe    = regexp.MustCompile("(?s)```(?:rego|json)\n(.*?)\n```")
	solutionRe = regexp.MustCompile(`(?s)<details class="opa-lab__solution"(.*?)>(.*?)</details>`)
)

// lab is one parsed Policy Court lab.
type lab struct {
	File, ID, Mode, Query string
	Roles                 map[string]string // role -> starting text
	Solution              string            // replacement text, "" if none
	SolutionRole          string            // which role the solution replaces
}

func main() {
	if len(os.Args) < 3 || os.Args[1] != "check" {
		fmt.Println("usage: go run . check <posts dir>")
		os.Exit(2)
	}
	labs, err := findLabs(os.Args[2])
	if err != nil {
		fmt.Println(err)
		os.Exit(2)
	}
	failed := 0
	for _, l := range labs {
		if !l.verify() {
			failed++
		}
	}
	fmt.Printf("\n%d labs checked, %d failed\n", len(labs), failed)
	if failed > 0 {
		os.Exit(1)
	}
}

// findLabs reads every Markdown post in dir and extracts its labs in order.
func findLabs(dir string) ([]lab, error) {
	files, err := filepath.Glob(filepath.Join(dir, "*.md"))
	if err != nil {
		return nil, err
	}
	sort.Strings(files)
	var out []lab
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			return nil, err
		}
		for _, m := range labRe.FindAllStringSubmatch(string(raw), -1) {
			out = append(out, parseLab(filepath.Base(f), m[1], m[2]))
		}
	}
	return out, nil
}

// parseLab turns one lab's attributes and body into a lab value.
func parseLab(file, attrs, body string) lab {
	a := map[string]string{}
	for _, m := range attrRe.FindAllStringSubmatch(attrs, -1) {
		a[m[1]] = html.UnescapeString(m[2] + m[3])
	}
	l := lab{File: file, ID: a["id"], Mode: a["mode"], Query: a["query"], Roles: map[string]string{}, SolutionRole: "policy"}
	if l.Mode == "" {
		l.Mode = "court"
	}
	if sol := solutionRe.FindStringSubmatch(body); sol != nil {
		for _, m := range attrRe.FindAllStringSubmatch(sol[1], -1) {
			if m[1] == "role" {
				l.SolutionRole = m[2] + m[3]
			}
		}
		if f := fenceRe.FindStringSubmatch(sol[2]); f != nil {
			l.Solution = f[1]
		}
		body = strings.Replace(body, sol[0], "", 1)
	}
	blocks := fenceRe.FindAllStringSubmatch(body, -1)
	for i, role := range strings.Fields(a["roles"]) {
		if i < len(blocks) {
			l.Roles[role] = blocks[i][1]
		}
	}
	return l
}

// verify prints the lab's starting score and checks its solution.
func (l lab) verify() bool {
	start := l.score(l.Roles)
	fmt.Printf("%-48s %-22s start %s", l.File, l.ID, start.summary)
	if l.Solution == "" {
		fmt.Println("  (no solution block)")
		return start.err == ""
	}
	roles := map[string]string{}
	for k, v := range l.Roles {
		roles[k] = v
	}
	roles[l.SolutionRole] = l.Solution
	sol := l.score(roles)
	fmt.Printf("  solution %s\n", sol.summary)
	if !sol.allMatch {
		fmt.Println("    FAIL:", sol.err, strings.Join(sol.misses, "; "))
	}
	return sol.allMatch
}

// labScore summarises one run of a lab.
type labScore struct {
	summary  string
	allMatch bool
	err      string
	misses   []string
}

// score runs the lab in its mode and compares rulings with expectations.
func (l lab) score(roles map[string]string) labScore {
	ctx := context.Background()
	if l.Mode == "appeal" {
		s := appealRequest{Policy: roles["policy"], Tests: roles["tests"], Data: roles["data"]}.Hear(ctx)
		if !s.OK {
			return labScore{summary: "ERROR", err: s.Error}
		}
		pass := 0
		var misses []string
		for _, t := range s.Tests {
			if t.Pass {
				pass++
				continue
			}
			misses = append(misses, t.Name)
		}
		return labScore{summary: fmt.Sprintf("%d/%d precedents upheld", pass, len(s.Tests)), allMatch: pass == len(s.Tests) && pass > 0, misses: misses}
	}
	s := courtRequest{Policy: roles["policy"], Data: roles["data"], Query: l.Query, Docket: roles["docket"]}.Hear(ctx)
	if !s.OK {
		return labScore{summary: "ERROR", err: s.Error}
	}
	var docket []courtCase
	_ = json.Unmarshal([]byte(roles["docket"]), &docket)
	match := 0
	var misses []string
	for i, c := range s.Cases {
		if rulingMatches(c, docket[i].Expect) {
			match++
			continue
		}
		got, _ := json.Marshal(c.Verdict)
		if c.Undefined {
			got = []byte("undefined")
		}
		if c.Error != "" {
			got = []byte("error: " + c.Error)
		}
		misses = append(misses, fmt.Sprintf("%s: got %s want %s", c.Name, got, docket[i].Expect))
	}
	return labScore{summary: fmt.Sprintf("%d/%d rulings match", match, len(s.Cases)), allMatch: match == len(s.Cases), misses: misses}
}

// rulingMatches applies the same comparison as sameRuling() in
// policy-court.js: "undefined" matches an undefined verdict, and lists are
// compared without regard to order (violation sets have no order).
func rulingMatches(c caseRuling, expect json.RawMessage) bool {
	if c.Error != "" {
		return false
	}
	var want any
	if err := json.Unmarshal(expect, &want); err != nil {
		return false
	}
	if s, ok := want.(string); ok && s == "undefined" {
		return c.Undefined
	}
	if c.Undefined {
		return false
	}
	return canonical(c.Verdict) == canonical(want)
}

// canonical renders a JSON value with sorted object keys and sorted arrays.
func canonical(v any) string {
	switch x := v.(type) {
	case []any:
		parts := make([]string, len(x))
		for i, e := range x {
			parts[i] = canonical(e)
		}
		sort.Strings(parts)
		return "[" + strings.Join(parts, ",") + "]"
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		parts := make([]string, len(keys))
		for i, k := range keys {
			parts[i] = fmt.Sprintf("%q:%s", k, canonical(x[k]))
		}
		return "{" + strings.Join(parts, ",") + "}"
	default:
		// Normalise numbers: OPA returns json.Number, expectations float64.
		b, _ := json.Marshal(x)
		var f float64
		if json.Unmarshal(b, &f) == nil {
			return fmt.Sprint(f)
		}
		return string(b)
	}
}
