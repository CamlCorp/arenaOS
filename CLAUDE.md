# mac.are.na

## Feedback from the site (Agentation)
The site's pages load the Agentation toolbar, which syncs annotations to the agentation MCP server at
http://localhost:4747 (Claude Code starts it: `npx -y agentation-mcp server`).

When I say "watch mode", call agentation_watch_annotations in a loop.
For each annotation: read its thread, acknowledge actionable work, make the fix,
and verify it before resolving with a summary. Leave questions and unverified
work unresolved.
Continue watching until I say stop or timeout is reached.
