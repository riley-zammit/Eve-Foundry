-- The Image editing (ImageMagick) and Video editing (ffmpeg) plugins are gone. Their ids come off
-- agents, and their tools' gates and any secrets set for them go too.
UPDATE "Agent" SET "plugins" = array_remove(array_remove("plugins", 'image_editing'), 'video_editing');

DELETE FROM "ToolGate" WHERE "toolKey" IN ('imagemagick', 'ffmpeg');

DELETE FROM "PluginSecret" WHERE "pluginId" IN ('image_editing', 'video_editing');
