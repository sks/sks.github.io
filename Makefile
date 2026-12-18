.PHONY: site check agent-docs \
	talk-conf42 talk-conf42-html talk-conf42-pdf \
	talk-aswf-chinit talk-aswf-chinit-html talk-aswf-chinit-pdf \
	talk-aswf-esbom talk-aswf-esbom-html talk-aswf-esbom-pdf \
	talk-opa talk-opa-html talk-opa-pdf \
	talk-reactree talk-reactree-html talk-reactree-pdf \
	talk-ccr talk-ccr-html talk-ccr-pdf \
	talk-grafanacon talk-grafanacon-html talk-grafanacon-pdf \
	talk-mcp-security talk-mcp-security-html talk-mcp-security-pdf \
	talk-preop talk-preop-html talk-preop-pdf \
	talks-aswf talks-all

# ── Site build and checks (see AGENTS.md › Commands) ──
SITE_OUT ?= /tmp/productionnotes-site
JEKYLL_IMAGE := ghcr.io/actions/jekyll-build-pages:v1.0.13

# Build exactly like GitHub Pages (safe mode, same gems), then add Markdown copies.
site:
	rm -rf $(SITE_OUT) && mkdir -p $(SITE_OUT)
	docker run --rm -v "$(CURDIR)":/src:ro -v "$(SITE_OUT)":/out --entrypoint /bin/bash \
		$(JEKYLL_IMAGE) -c 'cd /src && github-pages build --source /src --destination /out'
	python3 scripts/build-markdown-mirror.py --src . --site-dir $(SITE_OUT)

check: site agent-docs
	python3 scripts/check-math-notations.py --site-dir $(SITE_OUT)

agent-docs:
	python3 scripts/check-agent-docs.py

TALK_DECK := talks/conf42-observability-2026/deck.md
TALK_DIR := talks/conf42-observability-2026
TALK_EXPORT := $(TALK_DIR)/exports

ASWF_CHINIT_DIR := talks/aswf-open-source-forum-2027-chinit
ASWF_CHINIT_DECK := $(ASWF_CHINIT_DIR)/deck.md
ASWF_CHINIT_EXPORT := $(ASWF_CHINIT_DIR)/exports

ASWF_ESBOM_DIR := talks/aswf-open-source-forum-2027-esbom
ASWF_ESBOM_DECK := $(ASWF_ESBOM_DIR)/deck.md
ASWF_ESBOM_EXPORT := $(ASWF_ESBOM_DIR)/exports

OPA_DIR := talks/opa-ast-agent-guardrails-2027
OPA_DECK := $(OPA_DIR)/deck.md
OPA_EXPORT := $(OPA_DIR)/exports

REACTREE_DIR := talks/reactree-evidence-gated-rca-2027
REACTREE_DECK := $(REACTREE_DIR)/deck.md
REACTREE_EXPORT := $(REACTREE_DIR)/exports

CCR_DIR := talks/go-agent-context-engineering-ccr-mcp-2027
CCR_DECK := $(CCR_DIR)/deck.md
CCR_EXPORT := $(CCR_DIR)/exports

GRAFANACON_DIR := talks/grafanacon-otel-clickhouse-100tb-2027
GRAFANACON_DECK := $(GRAFANACON_DIR)/deck.md
GRAFANACON_EXPORT := $(GRAFANACON_DIR)/exports

MCP_SECURITY_DIR := talks/mcp-security-oauth2-pitfalls-2027
MCP_SECURITY_DECK := $(MCP_SECURITY_DIR)/deck.md
MCP_SECURITY_EXPORT := $(MCP_SECURITY_DIR)/exports

PREOP_DIR := talks/preop-checklist-agent-harness-2027
PREOP_DECK := $(PREOP_DIR)/deck.md
PREOP_EXPORT := $(PREOP_DIR)/exports

talk-conf42: talk-conf42-pdf talk-conf42-html

talk-conf42-pdf:
	mkdir -p $(TALK_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(TALK_DECK) \
		--theme-set $(TALK_DIR)/theme.css \
		--allow-local-files \
		-o $(TALK_EXPORT)/deck.pdf

talk-conf42-html:
	mkdir -p $(TALK_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(TALK_DECK) \
		--theme-set $(TALK_DIR)/theme.css \
		--allow-local-files \
		--html \
		-o $(TALK_EXPORT)/deck.html

talk-aswf-chinit: talk-aswf-chinit-pdf talk-aswf-chinit-html

talk-aswf-chinit-pdf:
	mkdir -p $(ASWF_CHINIT_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(ASWF_CHINIT_DECK) \
		--theme-set $(ASWF_CHINIT_DIR)/theme.css \
		--allow-local-files \
		-o $(ASWF_CHINIT_EXPORT)/deck.pdf

talk-aswf-chinit-html:
	mkdir -p $(ASWF_CHINIT_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(ASWF_CHINIT_DECK) \
		--theme-set $(ASWF_CHINIT_DIR)/theme.css \
		--allow-local-files \
		--html \
		-o $(ASWF_CHINIT_EXPORT)/deck.html

talk-aswf-esbom: talk-aswf-esbom-pdf talk-aswf-esbom-html

talk-aswf-esbom-pdf:
	mkdir -p $(ASWF_ESBOM_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(ASWF_ESBOM_DECK) \
		--theme-set $(ASWF_ESBOM_DIR)/theme.css \
		--allow-local-files \
		-o $(ASWF_ESBOM_EXPORT)/deck.pdf

talk-aswf-esbom-html:
	mkdir -p $(ASWF_ESBOM_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(ASWF_ESBOM_DECK) \
		--theme-set $(ASWF_ESBOM_DIR)/theme.css \
		--allow-local-files \
		--html \
		-o $(ASWF_ESBOM_EXPORT)/deck.html

talk-opa: talk-opa-pdf talk-opa-html

talk-opa-pdf:
	mkdir -p $(OPA_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(OPA_DECK) \
		--theme-set $(OPA_DIR)/theme.css \
		--allow-local-files \
		-o $(OPA_EXPORT)/deck.pdf

talk-opa-html:
	mkdir -p $(OPA_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(OPA_DECK) \
		--theme-set $(OPA_DIR)/theme.css \
		--allow-local-files \
		--html \
		-o $(OPA_EXPORT)/deck.html

talk-reactree: talk-reactree-pdf talk-reactree-html

talk-reactree-pdf:
	mkdir -p $(REACTREE_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(REACTREE_DECK) \
		--theme-set $(REACTREE_DIR)/theme.css \
		--allow-local-files \
		-o $(REACTREE_EXPORT)/deck.pdf

talk-reactree-html:
	mkdir -p $(REACTREE_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(REACTREE_DECK) \
		--theme-set $(REACTREE_DIR)/theme.css \
		--allow-local-files \
		--html \
		-o $(REACTREE_EXPORT)/deck.html

talk-ccr: talk-ccr-pdf talk-ccr-html

talk-ccr-pdf:
	mkdir -p $(CCR_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(CCR_DECK) \
		--theme-set $(CCR_DIR)/theme.css \
		--allow-local-files \
		-o $(CCR_EXPORT)/deck.pdf

talk-ccr-html:
	mkdir -p $(CCR_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(CCR_DECK) \
		--theme-set $(CCR_DIR)/theme.css \
		--allow-local-files \
		--html \
		-o $(CCR_EXPORT)/deck.html

talk-grafanacon: talk-grafanacon-pdf talk-grafanacon-html

talk-grafanacon-pdf:
	mkdir -p $(GRAFANACON_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(GRAFANACON_DECK) \
		--theme-set $(GRAFANACON_DIR)/theme.css \
		--allow-local-files \
		-o $(GRAFANACON_EXPORT)/deck.pdf

talk-grafanacon-html:
	mkdir -p $(GRAFANACON_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(GRAFANACON_DECK) \
		--theme-set $(GRAFANACON_DIR)/theme.css \
		--allow-local-files \
		--html \
		-o $(GRAFANACON_EXPORT)/deck.html

talk-mcp-security: talk-mcp-security-pdf talk-mcp-security-html

talk-mcp-security-pdf:
	mkdir -p $(MCP_SECURITY_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(MCP_SECURITY_DECK) \
		--theme-set $(MCP_SECURITY_DIR)/theme.css \
		--allow-local-files \
		-o $(MCP_SECURITY_EXPORT)/deck.pdf

talk-mcp-security-html:
	mkdir -p $(MCP_SECURITY_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(MCP_SECURITY_DECK) \
		--theme-set $(MCP_SECURITY_DIR)/theme.css \
		--allow-local-files \
		--html \
		-o $(MCP_SECURITY_EXPORT)/deck.html

talk-preop: talk-preop-pdf talk-preop-html

talk-preop-pdf:
	mkdir -p $(PREOP_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(PREOP_DECK) \
		--theme-set $(PREOP_DIR)/theme.css \
		--allow-local-files \
		-o $(PREOP_EXPORT)/deck.pdf

talk-preop-html:
	mkdir -p $(PREOP_EXPORT)
	npx --yes @marp-team/marp-cli@4.1.0 $(PREOP_DECK) \
		--theme-set $(PREOP_DIR)/theme.css \
		--allow-local-files \
		--html \
		-o $(PREOP_EXPORT)/deck.html

talks-aswf: talk-aswf-chinit talk-aswf-esbom
talks-all: talk-conf42 talk-aswf-chinit talk-aswf-esbom talk-opa talk-reactree talk-ccr talk-grafanacon talk-mcp-security talk-preop
