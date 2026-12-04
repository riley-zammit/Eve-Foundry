import { describe, expect, it } from "vitest";
import { linkedPlace } from "../../../../app/factories/[factoryId]/_components/builder";

// A linked channel's place id says whether it answers a group of people or one person, which
// changes how the inspector tells people to message the factory.

describe("linkedPlace", () => {
    it("tells a Discord server from a DM with the bot", () => {
        const server = linkedPlace("discord", "1100000000000000001");
        const dm = linkedPlace("discord", "dm:1200000000000000002");

        expect(server).toBe("group");
        expect(dm).toBe("private");
    });

    it("tells a Telegram group, by its negative id, from a private chat", () => {
        const group = linkedPlace("telegram", "-1001234567890");
        const privateChat = linkedPlace("telegram", "123456789");

        expect(group).toBe("group");
        expect(privateChat).toBe("private");
    });
});
