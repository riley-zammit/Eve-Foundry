-- web_search and web_fetch moved from library tools into the Web Search plugin, and the delegate
-- tool is gone: subagents do its job. An agent with either web tool gets the plugin instead.

UPDATE "Agent" agent
SET "plugins" = array_append(agent."plugins", 'web_search')
WHERE NOT ('web_search' = ANY(agent."plugins"))
AND EXISTS (
    SELECT 1
    FROM "AgentTool" link
    JOIN "Tool" tool ON tool."id" = link."toolId"
    WHERE link."agentId" = agent."id" AND tool."template" IN ('web_search', 'web_fetch')
);

-- Plugin tools are gated by name, so each factory's gate on its oldest copy of a web tool moves to
-- the tool's name. Plugin tools can't review results, so a result review becomes a run approval.
INSERT INTO "ToolGate" ("factoryId", "toolKey", "run", "criterion", "result")
SELECT DISTINCT ON (tool."factoryId", tool."template")
    tool."factoryId",
    tool."template",
    CASE WHEN gate."result" = 'always' AND gate."run" = 'never' THEN 'always' ELSE gate."run" END,
    gate."criterion",
    'never'
FROM "Tool" tool
JOIN "ToolGate" gate ON gate."factoryId" = tool."factoryId" AND gate."toolKey" = tool."id"
WHERE tool."template" IN ('web_search', 'web_fetch')
ORDER BY tool."factoryId", tool."template", tool."createdAt"
ON CONFLICT ("factoryId", "toolKey") DO NOTHING;

DELETE FROM "ToolGate" gate
USING "Tool" tool
WHERE gate."factoryId" = tool."factoryId" AND gate."toolKey" = tool."id" AND tool."template" IN ('web_search', 'web_fetch', 'delegate');

-- Their attachments go with them.
DELETE FROM "Tool" WHERE "template" IN ('web_search', 'web_fetch', 'delegate');
