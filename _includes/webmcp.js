(function () {
  // WebMCP tools for in-browser agents. Everything comes from
  // /assets/posts-index.json (built from site.posts on every build) and the
  // per-post Markdown copies written by scripts/build-markdown-mirror.py, so
  // new posts and series need no edits here.
  var INDEX_URL = "/assets/posts-index.json";
  var DEFAULT_MAX_CHARS = 40000;
  var indexPromise = null;

  function modelContext() {
    if (document.modelContext) {
      return document.modelContext;
    }
    if (typeof navigator !== "undefined" && navigator.modelContext) {
      return navigator.modelContext;
    }
    return null;
  }

  function loadIndex() {
    if (!indexPromise) {
      indexPromise = fetch(INDEX_URL, { credentials: "same-origin" })
        .then(function (res) {
          if (!res.ok) {
            throw new Error("posts-index fetch failed: " + res.status);
          }
          return res.json();
        })
        .catch(function (err) {
          indexPromise = null; // let the next call retry
          throw err;
        });
    }
    return indexPromise;
  }

  function normalize(text) {
    return String(text || "").toLowerCase();
  }

  function tokens(text) {
    return normalize(text)
      .split(/[^a-z0-9.+#-]+/)
      .filter(function (t) {
        return t.length > 1;
      });
  }

  // Index URLs are absolute (production origin). Use the path so the same
  // code works on localhost and previews.
  function pathOf(url) {
    try {
      return new URL(url, location.origin).pathname;
    } catch (e) {
      return String(url || "");
    }
  }

  function summary(post) {
    var out = {
      title: post.title,
      url: post.url,
      markdown_url: post.md_url,
      date: post.date,
      description: post.description || undefined,
      tags: post.tags && post.tags.length ? post.tags : undefined,
    };
    if (post.series) {
      out.series = post.series;
      out.series_part = post.series_order || undefined;
    }
    return out;
  }

  function json(value) {
    return JSON.stringify(value, null, 2);
  }

  function scorePost(post, terms) {
    var title = normalize(post.title);
    var tags = (post.tags || []).map(normalize).join(" ");
    var desc = normalize(post.description);
    var series = normalize(post.series);
    var score = 0;
    var matched = 0;
    terms.forEach(function (term) {
      var s = 0;
      if (title.indexOf(term) !== -1) s += 3;
      if (tags.indexOf(term) !== -1) s += 2;
      if (desc.indexOf(term) !== -1) s += 1;
      if (series.indexOf(term) !== -1) s += 1;
      if (s) matched += 1;
      score += s;
    });
    return { score: score, matched: matched };
  }

  function byDateDesc(a, b) {
    return a.post.date < b.post.date ? 1 : a.post.date > b.post.date ? -1 : 0;
  }

  // Shared ranking for the search_posts tool and the /search/ page.
  function rankPosts(args, maxLimit) {
    var terms = tokens(args && args.query);
    var tag = normalize(args && args.tag).trim();
    var limit = Math.min(Math.max(Number(args && args.limit) || 8, 1), maxLimit || 20);

    return loadIndex().then(function (index) {
      var posts = (index.posts || []).filter(function (post) {
        return !tag || (post.tags || []).map(normalize).indexOf(tag) !== -1;
      });
      var scored = posts.map(function (post) {
        var s = terms.length ? scorePost(post, terms) : { score: 0, matched: 0 };
        return { post: post, score: s.score, matched: s.matched };
      });

      var mode = "all_terms";
      var hits = scored;
      if (terms.length) {
        hits = scored.filter(function (h) {
          return h.matched === terms.length;
        });
        if (!hits.length) {
          // Nothing matches every word: fall back to best partial matches.
          mode = "any_term";
          hits = scored.filter(function (h) {
            return h.matched > 0;
          });
        }
      }
      hits.sort(function (a, b) {
        return b.matched - a.matched || b.score - a.score || byDateDesc(a, b);
      });

      return {
        query: (args && args.query) || "",
        tag: tag || undefined,
        match: terms.length ? mode : "latest",
        total: hits.length,
        results: hits.slice(0, limit).map(function (h) {
          return summary(h.post);
        }),
      };
    });
  }

  function searchPosts(args) {
    return rankPosts(args, 20).then(function (out) {
      out.hint = "Call get_post with a result's url to read it as Markdown.";
      return json(out);
    });
  }

  // Exposed for the on-site search page; same ranking agents get.
  window.PNPostSearch = {
    search: function (args) {
      return rankPosts(args, 50);
    },
  };

  function findPost(index, ref) {
    var posts = index.posts || [];
    var wanted = ref ? normalize(ref).trim() : "";
    var path = wanted ? pathOf(wanted) : location.pathname;
    if (!/\/$/.test(path)) path += "/";
    var slug = wanted.replace(/^\/+|\/+$/g, "");
    for (var i = 0; i < posts.length; i++) {
      var postPath = pathOf(posts[i].url);
      if (postPath === path) return posts[i];
      if (slug && !/[/:]/.test(slug) && postPath.replace(/\/$/, "").split("/").pop() === slug) {
        return posts[i];
      }
    }
    return null;
  }

  function getPost(args) {
    var ref = args && (args.url || args.slug);
    var offset = Math.max(Number(args && args.offset) || 0, 0);
    var maxChars = Math.min(Math.max(Number(args && args.max_chars) || DEFAULT_MAX_CHARS, 1000), 200000);

    return loadIndex().then(function (index) {
      var post = findPost(index, ref);
      if (!post) {
        return ref
          ? "No post matches " + JSON.stringify(ref) + ". Use search_posts to find its URL."
          : "This page is not a blog post. Pass a post url or slug, or use search_posts.";
      }
      return fetch(pathOf(post.md_url), { credentials: "same-origin" })
        .then(function (res) {
          if (!res.ok) {
            throw new Error("markdown fetch failed: " + res.status);
          }
          return res.text();
        })
        .then(function (text) {
          var chunk = text.slice(offset, offset + maxChars);
          var end = offset + chunk.length;
          if (end < text.length) {
            chunk +=
              "\n\n[Truncated: showing characters " + offset + "-" + end + " of " + text.length +
              ". Call get_post again with offset=" + end + " for the rest.]";
          }
          return chunk;
        });
    });
  }

  function listSeries() {
    return loadIndex().then(function (index) {
      return json({
        series: (index.series || []).map(function (s) {
          return {
            title: s.title,
            url: s.url || undefined,
            description: s.description || undefined,
            posts: s.post_count,
          };
        }),
        hint: "Call get_series with a title to list its parts in reading order.",
      });
    });
  }

  function getSeries(args) {
    var wanted = normalize(args && args.title).trim();
    return loadIndex().then(function (index) {
      var all = index.series || [];
      var match = all.filter(function (s) {
        return normalize(s.title) === wanted;
      })[0];
      if (!match && wanted) {
        match = all.filter(function (s) {
          return normalize(s.title).indexOf(wanted) !== -1;
        })[0];
      }
      if (!match) {
        return (
          "No series matches " + JSON.stringify((args && args.title) || "") +
          ". Known series: " + all.map(function (s) { return s.title; }).join("; ")
        );
      }
      var parts = (index.posts || [])
        .filter(function (p) {
          return p.series === match.title;
        })
        .sort(function (a, b) {
          var ao = Number(a.series_order) || Infinity;
          var bo = Number(b.series_order) || Infinity;
          return ao - bo || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
        });
      return json({
        title: match.title,
        url: match.url || undefined,
        description: match.description || undefined,
        parts: parts.map(summary),
      });
    });
  }

  function listTopicHubs() {
    return loadIndex().then(function (index) {
      return json({
        topic_hubs: index.topic_hubs || [],
        series: (index.series || []).map(function (s) {
          return { title: s.title, url: s.url || undefined };
        }),
        llms_txt: index.llms_txt_url,
      });
    });
  }

  function openNewsletter() {
    return loadIndex().then(function (index) {
      var url = index.newsletter_url;
      if (!url) {
        return "Newsletter URL is not configured.";
      }
      window.location.assign(url);
      return "Navigating to newsletter: " + url;
    });
  }

  var READ_ONLY = { readOnlyHint: true };

  var TOOLS = [
    {
      name: "search_posts",
      description:
        "Search Production Notes posts (production AI agents, evals, guardrails/OPA, SRE, Go, ClickHouse). " +
        "Matches every word of the query against title, tags, description and series, ranked by relevance then date. " +
        "With no query, returns the latest posts. Returns JSON with url and markdown_url per result.",
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Words to match, e.g. 'opa time windows' or 'clickhouse spot'.",
          },
          tag: {
            type: "string",
            description: "Optional single lowercase tag filter, e.g. 'sre' or 'ai-agents'.",
          },
          limit: {
            type: "integer",
            description: "Max results to return (1-20). Defaults to 8.",
            minimum: 1,
            maximum: 20,
          },
        },
      },
      annotations: READ_ONLY,
      execute: searchPosts,
    },
    {
      name: "get_post",
      description:
        "Read a Production Notes post as clean Markdown (front matter with title, date, tags, series, canonical URL, then the body). " +
        "Pass a post url or slug; with neither, reads the post open in this tab. Long posts are paged with offset.",
      inputSchema: {
        type: "object",
        properties: {
          url: { type: "string", description: "Post URL or path, e.g. /blog/why-go/." },
          slug: { type: "string", description: "Post slug, e.g. why-go. Used if url is not given." },
          offset: { type: "integer", minimum: 0, description: "Character offset to start from. Defaults to 0." },
          max_chars: {
            type: "integer",
            minimum: 1000,
            maximum: 200000,
            description: "Max characters to return. Defaults to " + DEFAULT_MAX_CHARS + ".",
          },
        },
      },
      annotations: READ_ONLY,
      execute: getPost,
    },
    {
      name: "list_series",
      description: "List the multi-part series on Production Notes with their landing pages and post counts.",
      inputSchema: { type: "object", properties: {} },
      annotations: READ_ONLY,
      execute: listSeries,
    },
    {
      name: "get_series",
      description: "List every part of one series in reading order, with url and markdown_url for each part.",
      inputSchema: {
        type: "object",
        properties: {
          title: {
            type: "string",
            description: "Series title or a distinctive part of it, e.g. 'Demystifying Open Policy Agent' or 'clickhouse'.",
          },
        },
        required: ["title"],
      },
      annotations: READ_ONLY,
      execute: getSeries,
    },
    {
      name: "list_topic_hubs",
      description:
        "List curated entry points for Production Notes: topic hubs, series, and the llms.txt site map. Use to orient before searching.",
      inputSchema: { type: "object", properties: {} },
      annotations: READ_ONLY,
      execute: listTopicHubs,
    },
    {
      name: "open_newsletter",
      description:
        "Open the Production Notes email newsletter subscribe page (Substack) in this tab. Use only when the user wants to subscribe.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: false },
      execute: openNewsletter,
    },
  ];

  function register() {
    var ctx = modelContext();
    if (!ctx || typeof ctx.registerTool !== "function") {
      return;
    }
    TOOLS.forEach(function (tool) {
      var execute = tool.execute;
      try {
        ctx.registerTool({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: tool.annotations,
          execute: function (args) {
            return execute(args || {});
          },
        });
      } catch (err) {
        // One bad registration (e.g. a name already taken) must not stop the rest.
        if (window.console) console.warn("webmcp: could not register " + tool.name, err);
      }
    });
  }

  register();
})();
