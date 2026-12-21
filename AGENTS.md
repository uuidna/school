## Cross-repo rules (author, every repo)

- **Payload does all via hooks** (author, 2026-12-11, in each repo that uses Payload or serves MCP to Payload): "let payload do all via hooks to meet the standards as https://payloadcms.com/docs/getting-started/what-is-payload intoduction explains and links to all needed to achieve any goal is a rule to strictly follow via llm mcp wired to payload itself" — "so every widget is served from payload itself".
- **Massive batches run on crypto logic, for minimum time and cost at all times:**
  - Key every item by its content address (UUID, SHA-256).
  - An item whose address is already sealed is checked with one hash comparison (qpu `verify { uuid, content }`), never recomputed or asked again.
  - Split the rest with qpu `shard { list, index, count: 16 }`; its shares cover the list exactly once (`textbook_shards_cover`, `textbook_shards_disjoint`). Run the shares in parallel.
  - Fold the results into one merkle root, so the whole batch is verified by one comparison, and memoise by that root.
  - Reuse this repo's own content-addressed caches where it has them, and never rerun what an unchanged digest already sealed.
  - Write only when an item's address changed: the same address means no database row, no commit, no publish, no cache renewal.
  - On a root mismatch, descend the tree to the leaves that changed and redo only those.
  - Read a collection in one keyed query, not page by page; pace writes to what the store accepts, since a retry storm costs more than the batch it retries.
  - Report a batch's wall time and how many items were actually recomputed.
