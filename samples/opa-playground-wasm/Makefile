# Rebuilds the in-browser OPA engine used by the "Demystifying Open Policy Agent" labs.
OPA_VERSION := 1.23.2
OUT := ../../assets/opa

.PHONY: build
build:
	GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o opa.wasm .
	mkdir -p $(OUT)
	gzip -9 -c opa.wasm > $(OUT)/opa-$(OPA_VERSION).wasm.gz
	cp "$$(go env GOROOT)/lib/wasm/wasm_exec.js" $(OUT)/wasm_exec.js
	@ls -la $(OUT)

# Verify every Policy Court lab in the posts: starting score and solution.
.PHONY: check
check:
	go run . check ../../_posts
