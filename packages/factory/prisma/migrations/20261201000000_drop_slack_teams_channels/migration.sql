-- Slack and Teams channels are gone: each needs an install flow per workspace. Their rows were
-- never live.
DELETE FROM "Channel" WHERE "kind" IN ('slack', 'teams');
