//go:build js && wasm

package main

// main_js.go is the browser entry point. It registers three functions on the
// JavaScript global object and then blocks forever so they stay callable:
//
//	opaCourt(policy, data, query, docketJSON) -> JSON courtSession
//	opaLawMap(policy)                         -> JSON lawMap
//	opaAppeal(policy, tests, data)            -> JSON appealSession
//
// Every function returns a JSON string and never throws, so the JavaScript
// side only has to JSON.parse the reply and check "ok".
// After registering, it calls window.__opaReady() if the page defined it;
// assets/js/policy-court.js uses that to know the engine has started.

import (
	"context"
	"syscall/js"

	"github.com/open-policy-agent/opa/v1/version"
)

func main() {
	js.Global().Set("opaCourt", js.FuncOf(func(_ js.Value, a []js.Value) any {
		if len(a) < 4 {
			return `{"ok":false,"error":"opaCourt needs policy, data, query, docket"}`
		}
		req := courtRequest{Policy: a[0].String(), Data: a[1].String(), Query: a[2].String(), Docket: a[3].String()}
		return mustJSON(req.Hear(context.Background()))
	}))
	js.Global().Set("opaLawMap", js.FuncOf(func(_ js.Value, a []js.Value) any {
		if len(a) < 1 {
			return `{"ok":false,"error":"opaLawMap needs a policy"}`
		}
		return mustJSON(mapRequest{Policy: a[0].String()}.Draw())
	}))
	js.Global().Set("opaAppeal", js.FuncOf(func(_ js.Value, a []js.Value) any {
		if len(a) < 3 {
			return `{"ok":false,"error":"opaAppeal needs policy, tests, data"}`
		}
		req := appealRequest{Policy: a[0].String(), Tests: a[1].String(), Data: a[2].String()}
		return mustJSON(req.Hear(context.Background()))
	}))
	js.Global().Set("opaVersion", js.ValueOf(version.Version))
	if cb := js.Global().Get("__opaReady"); cb.Type() == js.TypeFunction {
		cb.Invoke()
	}
	select {}
}
