# What calibre-mcp-next can learn from AWS NeptuneMemory

Status: research note, 2026-12-17. No ADR; it decides nothing. It feeds the Semantic slice after
parity ([ADR-0005](../adr/0005-port-semantic-search-behind-the-eval-gate.md)), the tool and result
design ([ADR-0008](../adr/0008-narrow-tools-for-host-tool-search.md),
[ADR-0010](../adr/0010-results-readable-in-both-channels.md),
[ADR-0042](../adr/0042-search-expressions-go-to-calibre-as-written-with-search-hints.md)) and the
Write slice. Artem picks from the ranked list at the end.

**Subject.** [aws/neptune-memory](https://github.com/aws/neptune-memory) (Apache-2.0), a Python MCP
server that gives coding agents a shared graph memory on Amazon Neptune Analytics, S3, S3 Vectors and
Bedrock. Every read is pinned to commit
[`90eb6b39`](https://github.com/aws/neptune-memory/tree/90eb6b39bb328af80beae78d3ffc66675fe1e18a)
(`main` on 2026-12-16 and still `main` on 2026-12-17), fetched with `gh api` and read on
**2026-12-17**. Links below go to that commit; `NM/` abbreviates
`https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/`.

**Labels.** Each claim is one of:

- **[read]**: read in the source code at the pinned commit.
- **[doc]**: the project's own claim in its docs or docstrings, not checked against code.
- **[inferred]**: my conclusion from what was read; not stated by the source and not run.

Nothing was run: there is no Neptune graph here. The summary in claude-code-mastery-v3 (branch
`research/neptune-memory`, `research/neptune-memory.md`) was used only to find files; two of its
claims turned out wrong at source (§1.4, §2.1).

## 1. Semantic search mechanics

### 1.1 One tool, three arms, chosen in order rather than fused

`GraphSearch` ([NM/neptune_memory/server.py#L2317-L2766](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/server.py#L2317-L2766))
runs these steps:

1. **Vector arm** [read]. A non-empty query is embedded with `purpose="query"` and sent to
   `neptune.algo.vectors.topK.byEmbedding`. A `types` filter is pushed into the HNSW search as a
   `vertexFilter` on `~label` (L2551-L2575). `topK` is `min(limit*3, 200)`, raised to
   `min(that*5, 1000)` when a scope, tag or audience post-filter will thin the list (L2562-L2564).
   Results are ordered by `score` ascending: a distance, lower is closer. The steering module states
   the same of Neptune's score ("L2 distance — lower is closer",
   [NM/neptune_memory/steering.py#L14](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/steering.py#L14)).
   No similarity floor is applied: every candidate that survives the filters is returned
   [read, L2586-L2603]. The score is rounded to one decimal place in the result (L2602).
2. **Post-filters** [read, L2497-L2603]. Scope membership (with `scope_walk` `exact|up|down|both`
   over the scope tree), tags (AND, through `dcterms:subject` → `skos:Concept`), audience (room), and
   `since`/`until` on `dcterms:created` are applied in Python to the topK candidates, so a narrow
   filter can return fewer than `limit` hits even when more exist [inferred].
3. **Keyword fallback** [read, L2619-L2758]. It runs **only when the vector arm returned nothing
   after filtering**. Words longer than 2 characters, the first 5 of them, are matched with
   `toLower(field) CONTAINS $w` against one field per type
   (`_KEYWORD_SEARCH_TARGETS`, L2306-L2315: the description of an Issue, the title of a Procedure, the
   agent response of an Episode…), 20 rows per word and type (`_KW_PER_QUERY_LIMIT`, L87). The score
   is the count of words that hit. No stemming, no BM25.
4. **List mode** [read, L2626-L2701]. An empty query with `types` or `scope_id` lists entities newest
   first, with the filters pushed into Cypher so `LIMIT` counts filtered rows (the fix for a bug the
   comment names).

There is **no link traversal in `GraphSearch`** [read]: the only graph walk is the scope tree for
`scope_walk`. Following edges (Issue → Position → Argument → Evidence) is a separate tool,
`IBISTraceIssues`, or raw Cypher through `GraphQuery`
([NM/neptune_memory/MCP_API_GUIDE.md#L42-L87](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/MCP_API_GUIDE.md#L42-L87), [doc]).

### 1.2 The one place with fusion: episodes, RRF k=60 over a local BM25 index

When the request can include Episodes and episodes are stored locally (the default
`NEPTUNE_MEMORY_EPISODE_STORAGE=local`), `_merge_daemon` (L2448-L2490) asks a local search daemon and
fuses its list with the graph arm's list through `_merge_results`
([server.py#L2253-L2297](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/server.py#L2253-L2297)) [read]:

- Reciprocal Rank Fusion (RRF) with **k = 60**, rank-based, dedup by short-form id; each result carries
  `rrf_score`, `found_in: ["graph","local"]` and the raw `bm25_score`; the response carries
  `method: "hybrid"` and `sources: {graph, local, overlap}`.
- The daemon is a Tantivy (Rust BM25 library) index over the local episode JSONL, with text fields
  `description`, `abstract`, `agent_response` and exact-match keyword fields for scope, session, cwd
  and audience ([NM/neptune_memory/episode_index/schema.py](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/episode_index/schema.py)) [read].
  Full text is indexed, 10,000 characters per field are stored for hits, and a schema change drops and
  rebuilds the index from the JSONL on the next start [read].
- Filters the daemon cannot see (tags are graph edges) are applied after fusion on its arm only; the
  comment records a known gap: a later `ScopeAddMember` never reaches the daemon's scope field [read,
  L2475-L2485].

Compared with ours [inferred]: the Old server's Hybrid ranking (Glossary) fuses a vector half and a
keyword half **for every query**, with stemming per Language pack. NeptuneMemory's general arm is
"vector, else substring"; fusion exists only for one entity type, where it has a real BM25 index. The
design is not ahead of ours; what is worth noting is the result fields (`found_in`, both raw scores,
the per-arm counts), which make a fused list explainable to the agent and to an eval.

### 1.3 What gets embedded

- **Embedding providers** [doc+read]: Titan Text Embeddings V2 (default) or Nova Embed on Bedrock,
  Ollama, or a plugin; the model identity is recorded on the graph, and `_embed` refuses a vector
  space the graph does not record
  ([NM/README.md#L375-L403](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/README.md#L375-L403),
  [graph.py#L4273-L4296](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/graph.py#L4273-L4296)).
- **One vector per node, no chunking** [read]. `_store_jsonld` joins every string property longer than
  3 characters into one text and embeds its first `EMBED_INPUT_MAX_CHARS` = 8,000 characters
  ([graph.py#L2896](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/graph.py#L2896),
  [#L3065](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/graph.py#L3065),
  [vocab.py#L325](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/vocab.py#L325)).
  Versioned updates re-embed the current text cut to the same length (`_embed_node(cid,
  cur_text[:S3V_EMBED_LENGTH])`, server.py L1821). A Resource's content is embedded from its body,
  the first 32 KB read back from S3, or extracted PDF text, again cut to 8,000 characters
  (server.py L7709-L7727).
- A text longer than the model's input simply loses its tail: nothing in the files read splits a long
  text into several vectors [read, for the files read].

### 1.4 Summarise, then embed: what the code actually does

The README says content over 4 KB is tiered to S3 with a Bedrock summary inline, and "the summary is
what gets embedded"
([README.md#L473-L477](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/README.md#L473-L477), [doc]).
The code is more mixed [read]:

- `_tier_to_s3` ([graph.py#L4688-L4711](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/graph.py#L4688-L4711))
  fires when `len(content) > 4096` (`S3_THRESHOLD`, L167; the comment says bytes, the test counts
  characters). It writes the full text to S3, makes an **abstract** and returns it to replace the
  field inline on the node.
- The abstract (`_generate_abstract`,
  [graph.py#L4349-L4431](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/graph.py#L4349-L4431))
  targets **200 characters** (`_ABSTRACT_MAX`), capped at 400, from `amazon.nova-micro-v1:0`, which
  sees only the **first 8,000 characters** of the content. The prompt varies by content type (code,
  config/data, other). `NEPTUNE_MEMORY_SUMMARY_MODEL=off` replaces it with the content cut to
  200 characters; any non-credential Bedrock failure falls back to the same cut.
- **Graph vector (hot tier):** because the node now holds the abstract in place of the long field,
  the node vector embeds the abstract plus the node's other short strings. Here the README is right.
- **S3 Vectors (cold tier):** `_s3v_put(entity_id, content[:8000], {field, s3_uri, summary})`
  embeds the **head of the full content**, not the summary; the summary rides along as metadata and
  is what a cold hit shows as its `text`. The index is 1,024-dim cosine
  ([graph.py#L4648-L4686](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/graph.py#L4648-L4686)).
- `include_s3=True` runs a second, separate kNN query over the cold index and returns it beside the
  main list as `s3_results` (type `s3_overflow`, with `distance` and `s3_uri`); it is **not merged
  or re-ranked** with the hot list (server.py L2608-L2617, L2751-L2763) [read].

So the "summary" is a 200-character label of the first 8,000 characters, used as the hot-tier
embedding text and as the displayed snippet; the cold tier is a raw-head embedding. For a book this is
a title-and-blurb vector, not a summary of the book [inferred].

### 1.5 Ratings do not feed ranking

`AnnotationCreate` stores a 1–5 `schema:rating` on any entity, clamps the value, and returns the
target's new average
([server.py#L8510-L8559](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/server.py#L8510-L8559)) [read].
Its docstring says "Ratings feed into GraphSearch filtering" [doc], and the mastery-v3 summary repeats
that ratings "surface well-rated procedures ahead". **`GraphSearch` reads no rating**: it has no
rating parameter and its Cypher never touches `schema:rating` [read, L2317-L2766]. Likewise
`SteeringFeedback` (`aha|known|noise|wrong`, reason required for `aha` and `wrong`;
[server.py#L8566](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/server.py#L8566))
says it "tunes targeting" [doc], but no read of those signals was found in `steering.py`, `server.py`
or `graph.py` [read, for those files]. The steering matcher's own ranking is an L2 threshold of 1.2
minus up to 0.3 for keyword hits (`KEYWORD_BOOST` 0.1 per hit;
[steering.py#L14-L17](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/steering.py#L14-L17)) [read].

The lesson [inferred]: they collect relevance feedback and do not yet use it, which is the cheap half.
The vocabulary of `SteeringFeedback` is the reusable part (§4.1).

## 2. A summary layer for calibre-mcp-next?

### 2.1 What NeptuneMemory's layer is, and is not

It is a fixed 200-character abstract of the first 8,000 characters, made once at write time by a
small cloud model, with a truncation fallback (§1.4). It is not chapter-level, not hierarchical, and
not used for routing: there is no step that picks entities by summary before searching their full
text [read]. Nothing in the repository measures whether the abstract helps retrieval; no eval of it
was found in the files read [read, for the files read].

### 2.2 What a summary layer would look like here [inferred]

Our Index already holds chunk vectors, keyword stems, sections and book metadata rows (Glossary,
**Index**). Two shapes are possible:

- **Book-level routing.** Embed one "book card" text per Book, pick the top N Books for the query,
  then run chunk search only inside them (or add a bonus to their chunks). It helps queries of the form
  "which book covers X" and hurts any query whose best passage sits in a Book whose card does not
  mention X: a routing miss can never be repaired downstream.
- **Section-level context.** Attach a short text per Outline section (heading path plus the first
  lines) to its chunks, so a chunk's vector or keyword half knows the chapter it sits in. That is
  closer to the old server's sections, and does not drop Books.

The text for either can be built **without a model**: Calibre's Comments (the book description most
Libraries already have), title, tags, and the Outline's headings for a book card; heading path plus
the first paragraph for a section. A generated summary would need an LLM over each Book. A cloud model
conflicts with the local, no-cloud design (§5). A local one (for example a small model under Ollama)
is possible, but costs hours of compute per Library on a laptop, and the result must be re-made when
the model changes [inferred; not measured].

### 2.3 Cost [inferred]

| Variant                           | Build cost (Library of ~1,100 Books)                        | Index change                             |
| --------------------------------- | ----------------------------------------------------------- | ---------------------------------------- |
| Book card from metadata + Outline | one `multilingual-e5-small` embedding per Book: minutes     | one vector row per Book, one rank stage  |
| Section context from Outline      | re-embed chunks with a heading prefix: a full Index rebuild | chunk text changes; Baseline re-frozen   |
| Generated summary (local LLM)     | one LLM call per Book over a truncated text: hours          | as book card, plus model pin and re-runs |

`multilingual-e5-small` takes 512 tokens per input, so a book card has to stay short; Calibre
Comments often fit, long Outlines do not [inferred].

### 2.4 How the ADR-0005 gate would measure it

ADR-0005 forbids ranking changes until the port reproduces the Baseline; each later change is a
re-frozen Baseline with its reason. So a summary layer is a **post-parity experiment** [read in
ADR-0005]:

1. Run the 113 Golden queries with and without the layer; compare Hit@1, Recall@5, MRR and nDCG@10,
   and read the top-10 list diff.
2. Split the comparison by query kind: book-level questions ("a book about X") should gain; passage
   questions must not lose. A gain that comes only from book-level queries says "routing helps
   discovery", not "routing helps passages".
3. For routing, also log **routing recall**: the share of Golden queries whose relevant Book is in the
   routed top N. Any miss there is a loss the downstream stages cannot repair, so it bounds the
   possible gain before any ranking metric is read.
4. Run it per Language pack (`en`, `ru`, `uk`); Comments are mostly English even for Russian Books
   [inferred], so cross-lingual routing is the likely weak spot.

## 3. Agent-facing tool design

### 3.1 Typed activity tools plus two escape hatches

NeptuneMemory registers **57 tools** [read: the `@mcp.tool()` functions in `server.py`], most typed
by activity (`TaskCreate`, `IBISAddArgument`, `ProcedureRun`, `RoomPost`…). The guide opens with a
"Decision Table" of situation → tool
([MCP_API_GUIDE.md#L30-L87](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/MCP_API_GUIDE.md#L30-L87), [doc]).
Two tools are escape hatches by design
([README.md#L638-L645](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/README.md#L638-L645), [doc]):

- `GraphQuery`: raw openCypher, "no schema validation and no GraphVersion check (by design)". Its
  docstring warns that prefixes are not expanded, so a prefixed label silently matches nothing on a
  read and creates a parallel label on a write
  ([server.py#L2001-L2030](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/server.py#L2001-L2030)) [read].
- `CreateEntity`: any JSON-LD document, status stored as a bare property, not the typed lifecycle
  ([server.py#L1937-L1960](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/server.py#L1937-L1960)) [read].

The hatches are guarded rather than trusted: a destructive-mutation guard and a mutation audit
(§4.2, §4.5).

Compared with ours [inferred]: ADR-0008 already has "one job and one result shape per tool", no
server-side meta-tools, and no tool-count cap; it has **no raw escape hatch**, and should not get one:
Calibre's own escape hatch is the Search expression, which already goes to Calibre as written
(ADR-0042). The point worth taking is the guide's warning style: `GraphQuery` names the silent-zero
failure ("silently match nothing") in the tool text, which is the same failure ADR-0042's Search hints
exist for.

### 3.2 JSON-LD responses

Every success response is wrapped with an `@context` holding only the prefixes the data uses and an
`@base` of the graph endpoint (`_jsonld`,
[graph.py#L363-L374](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/graph.py#L363-L374)) [read];
errors are plain `{"error": …}` with no context
([MCP_API_GUIDE.md#L1307-L1362](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/MCP_API_GUIDE.md#L1307-L1362), [doc]).
It serves their open-world graph and Linked Data browser. For an agent it is tokens with no steering
value; ADR-0010's budget and two-channel rule argue against copying it [inferred].

### 3.3 How results tell the agent what to do next

- **Write results carry the next call's input.** Every versioned create and update returns
  `current_version`, "the value to pass as the next call's `expected_version`" (MCP_API_GUIDE
  L1314-L1340, [doc]). The update tools refuse without it (§4.6).
- **Search results report their own method and truncation**: `method` (`vector|keyword|list|hybrid`),
  `has_more`, `limit`, the echoed `max_text_length`, and for hybrid `found_in` and `sources` [read,
  §1.1–§1.2].
- **Guidance lives in tool docstrings and the guide**, not in results: the `GraphSearch` docstring
  tells the agent to use `GraphQuery` "when vector search misses", and that entities written outside
  the server may have no embedding [read]. No `hint`/`next_step` field was found in `server.py`
  results [read: no such key].
- **Errors are named codes with a message** in places (`invalid_signal`, `reason_required`,
  `room_name_and_description_required`, `version_conflict: …`) and free text in others [read].
- `echo=true` returns the Cypher that ran, and on an error `committed_ops` and `failed_op` [doc].

Compared with ours [inferred]: ADR-0042's Search hints put the "what next" into the result, where a
model sees it at the moment it matters; NeptuneMemory relies on docstrings and so does not tell an
agent, in the result, that a vector search returned weak matches (it has no floor and rounds the
score). Two small ideas transfer: reporting **which arm found a hit** once Hybrid ranking lands, and
the `current_version`-style "here is the token for your next call", which our Cursors already do for
reads.

## 4. Practices worth porting

Each is a candidate with a cost; §6 ranks them.

### 4.1 Ratings and feedback on results as a relevance signal

What they have: 1–5 ratings on any entity and four-valued feedback on injected context, both stored
with author and time; neither feeds ranking (§1.5). Here: the eval's Golden queries are the relevance
labels, and nothing captures an agent's or Artem's verdict on a real result. A `calibre-mcp eval
capture` (CLI, not a tool) or a log record could turn "this hit was useful / noise / wrong" into
**candidate Golden queries**, reviewed by Artem before they enter the set. Using the signal in ranking
is a different thing: single-user, low volume, and it would move the Baseline without a reason the
eval can state [inferred]. Cost: small for capture; ranking use is not recommended.

### 4.2 Provenance on writes

What they have: every mutation records agent, session and time through PROV-O edges, and each tool
call is an `Interaction` node with a sequence number
([README.md#L842-L844](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/README.md#L842-L844),
[ARCHITECTURE.md#L158-L167](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/ARCHITECTURE.md#L158-L167), [doc]).
Here the Library is Calibre's, and Calibre has no field for "who changed this". Our Server log
already records each tool call with `client` and `pid` (ADR-0020). Provenance beyond that would mean
writing into a Custom column or Comments, a visible change to the user's data [inferred]. Cost:
medium, low value for one user. Fits only as part of §4.3.

### 4.3 Local append-only JSONL audit log with replay

What they have: every graph-mutating call (request and response, redacted) appended to
`~/.local/share/neptune-memory/audit/{graph}/{user}/{host}/{date}/{cwd}_{session}.jsonl`, rotated at
10 MB, gzipped on close, written fail-closed (if redaction fails, only the keys are written)
([NM/neptune_memory/audit.py#L1-L160](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/audit.py#L1-L160),
`_audited` at [server.py#L302-L321](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/server.py#L302-L321)) [read].
`bin/replay-audit.py` merges, sorts and replays the files into a fresh graph, with `--dry-run` and a
time window for a point-in-time-recovery gap
([NM/bin/replay-audit.py#L1-L24](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/bin/replay-audit.py#L1-L24)) [read].

Here: ADR-0020's Server log records write arguments **as lengths only** (titles, authors, tags,
Comments), so it cannot answer "what did the agent change in Book 812 last Tuesday" [read in
ADR-0020]. A **write journal** in the Data directory, one line per Committed write with the Fields
before and after, would answer it and allow an undo of one write; full replay is not needed, since
Calibre is the source of truth and has its own backups [inferred]. Cost: medium (the before values
need one read per write, which the Write slice already does for several tools: ADR-0027, and the
Comments diff of #685); the privacy cost is that metadata values land on disk, which ADR-0020 avoided
on purpose. Touches ADR-0020 and the Write slice.

### 4.4 Secret redaction at write time

What they have: `detect-secrets` plus regexes over all content before it is written, with a warning
to the agent, and fail-closed on harvested text
([graph.py#L4565-L4609](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/graph.py#L4565-L4609),
[NM/neptune_memory/redact.py](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/redact.py)) [read].
Their data is agent transcripts, where secrets are common. Ours is book metadata and Comments an agent
writes; a pasted token there is rare. ADR-0020 already never logs passwords, the `Authorization`
header or Book text [read]. A narrow check (refuse or warn when a Comments or Note write matches a
self-identifying token shape: AWS key ids, GitHub and Slack tokens, PEM blocks, JWTs) costs little
[inferred]. Cost: small; value small.

### 4.5 Write guards

What they have: on non-local endpoints, any `GraphQuery` segment with `DELETE`, `REMOVE` or a
whole-node `SET` must name its target by id inside the pattern; otherwise it is refused with
remediation text. Local endpoints are exempt
([MCP_API_GUIDE.md#L105-L120](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/MCP_API_GUIDE.md#L105-L120), [doc]).
Ours is stronger already: destructive and bulk writes ask the human through elicitation (ADR-0003),
writes are absent when the Write gate is off (ADR-0009), and Selections are Calibre expressions with a
Preview. One idea transfers [inferred]: their guard refuses **unbounded** targets. A bulk write whose
Selection matches the whole Library (or more than N% of it) could get a stronger Preview line, even
though elicitation already asks. Cost: small. Touches ADR-0035 / ADR-0003.

### 4.6 Versioned entities with stable ids

What they have: Procedures, Resources, Constraints and Decisions are versioned by a compare-and-swap
(CAS) version swap in one transaction, modelled in TLA+; every update requires `expected_version`
and returns the next one
([NM/neptune_memory/versioned_entity.py#L1-L26](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/neptune_memory/versioned_entity.py#L1-L26),
[ARCHITECTURE.md#L760-L771](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/ARCHITECTURE.md#L760-L771)) [read+doc].
Here: Calibre owns Book identity and has no version history. What transfers is **optimistic
concurrency**: an update could carry the `last_modified` the agent read, and refuse when Calibre's
differs, so an agent never overwrites a change Artem made in the GUI between its read and its write.
Whether the Content Server exposes a usable timestamp for that check is unverified here. Cost: medium;
it adds a parameter to every Write tool. Touches the Write slice.

### 4.7 Scopes for what gets captured

What they have: hooks capture every human-agent turn as an Episode, only in "bound" directories
([NM/docs/harnesses.md](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/docs/harnesses.md),
[README.md#L459-L470](https://github.com/aws/neptune-memory/blob/90eb6b39bb328af80beae78d3ffc66675fe1e18a/README.md#L459-L470), [doc]),
episode storage is `local|graph|both`, and the audit has a kill switch (`NEPTUNE_MEMORY_AUDIT=0`) [read].
We capture no conversations, so the transferable rule is narrow: **any new on-disk record (a write
journal, captured feedback) gets an environment switch and a stated scope**, as the Server log's file
sink already has a level filter [inferred]. Cost: part of whichever record is added.

## 5. What does not fit, and why

- **Graph store and open-world schema** (Neptune Analytics, JSON-LD, PROV-O, IBIS): our data is
  Calibre's Library, closed-world, reached over the Content Server; we add no entity types. JSON-LD
  `@context` costs tokens and conflicts with ADR-0010's budget.
- **Cloud models** (Bedrock embeddings and summaries, S3 Vectors): the server is local-first, the
  embedding model is locked to `multilingual-e5-small` (ADR-0005, Old server D-001/D-010), and a cloud
  summariser would send Book text out of the machine.
- **The hot/cold tier split**: it exists to keep a shared graph lean and costs a second, unmerged kNN
  query. A `node:sqlite` Index with brute-force cosine has no such pressure; a second list the agent
  must reconcile by hand is the opposite of Hybrid ranking.
- **Raw query and raw create escape hatches**: no equivalent of `GraphQuery`/`CreateEntity`; the
  Search expression is our hatch, and writes stay typed and Previewed (ADR-0008, ADR-0003).
- **Multi-agent features** (rooms, tasks, async workers, steering injection by hook, telemetry to
  CloudWatch): single user, one connection per server instance, no sessions (AGENTS.md).
- **Write-time chunk-free embedding of an 8,000-character head**: a Book is hundreds of thousands of
  characters; their one-vector-per-node design is right for short memories and wrong for Books.
- **Ratings in ranking**: one user, few signals, and it would move results in a way the Golden-query
  gate cannot attribute (§4.1).

## 6. Candidate ideas, ranked

Ranked by expected value per unit of effort for calibre-mcp-next. "Eval" says how ADR-0005's
retrieval eval (113 Golden queries; Hit@1, Recall@5, MRR, nDCG@10; top-10 list diff) would show the
gain; "n/a" means it is not a ranking change and needs another check.

| #   | Idea                                                                                                                                                  | Why                                                                                                                 | Touches                                         | Effort                           | How the eval shows it                                                                                                   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1   | **Explainable fused results**: each semantic hit names the arm(s) that found it and its rank in each (`found_in`, per-arm ranks), plus per-arm counts | Lets the agent and a reviewer see why a hit ranked; makes keyword-half bugs (old #634, `c++`) visible in one result | Semantic slice, ADR-0010 budget                 | S                                | n/a for ranking (Baseline unchanged); check the result-size budget and the tool-selection eval                          |
| 2   | **Book card from metadata + Outline, as a rank feature** (bonus to chunks of the top-N Books), not as a hard router                                   | Cheap book-level signal without an LLM; helps "which book covers X"                                                 | Semantic slice after parity, Index schema       | M                                | Re-frozen Baseline; gain on book-level Golden queries, no loss on passage queries; routing recall of top-N Books logged |
| 3   | **Write journal**: one JSONL line per Committed write with Fields before/after, in the Data directory, env switch, no replay tool                     | Answers "what did the agent change"; allows undo of one write                                                       | ADR-0020 (amend), Write slice, ADR-0027 reads   | M                                | n/a; a test that each write tool emits one line and a privacy note                                                      |
| 4   | **Feedback capture into candidate Golden queries** (`useful/noise/wrong` + reason, mirroring `SteeringFeedback`), reviewed by Artem                   | Grows the eval from real use instead of invented queries                                                            | Eval tooling (scripts), not a model-facing tool | S–M                              | More Golden queries; the eval itself gets wider, not a score change                                                     |
| 5   | **Section context on chunks** (heading path prefixed to chunk text)                                                                                   | Chunks know their chapter; plausibly helps queries phrased at chapter level                                         | Semantic slice after parity, full Index rebuild | M–L                              | Re-frozen Baseline; nDCG@10 and Recall@5 per Language pack                                                              |
| 6   | **Stale-write check**: Write tools accept the `last_modified` the agent read and refuse when Calibre's differs                                        | No silent overwrite of a GUI edit between read and write                                                            | Write slice, every Write tool                   | M                                | n/a; a test with a changed timestamp                                                                                    |
| 7   | **Unbounded-Selection warning** in bulk Previews (Selection matches the whole Library or > N%)                                                        | Catches an empty or wrong Search expression before the human confirms                                               | ADR-0035, ADR-0003                              | S                                | n/a; a Preview test                                                                                                     |
| 8   | **Secret-shape check on Comments and Notes writes** (warn or refuse)                                                                                  | Cheap guard against a pasted token ending up in the Library                                                         | Write slice                                     | S                                | n/a; a unit test of the shapes                                                                                          |
| 9   | **Generated per-Book summaries with a local LLM**                                                                                                     | Possibly better routing than Comments where Comments are missing                                                    | Semantic slice, new model pin                   | L (hours of compute per Library) | As #2, compared against #2 on the same queries; only worth it if #2's routing recall is the bottleneck                  |

Not ranked, because §5 rules them out: JSON-LD responses, cloud summariser or embedder, a cold tier,
raw query tools, ratings in ranking.
