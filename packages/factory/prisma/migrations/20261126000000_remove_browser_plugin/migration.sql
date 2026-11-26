-- The browser and "Files and shell" plugins are gone: the sandbox has no network, and code runs
-- through the Custom code plugin instead.
UPDATE "Agent" SET "plugins" = array_remove(array_remove("plugins", 'browser'), 'workspace');
