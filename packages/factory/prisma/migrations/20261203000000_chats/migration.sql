-- Each conversation with a factory's orchestrator, so the builder can list them.

-- CreateTable
CREATE TABLE "Chat" (
    "sessionId" TEXT NOT NULL,
    "factoryId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Chat_pkey" PRIMARY KEY ("sessionId")
);

-- CreateIndex
CREATE INDEX "Chat_factoryId_lastMessageAt_idx" ON "Chat"("factoryId", "lastMessageAt");

-- AddForeignKey
ALTER TABLE "Chat" ADD CONSTRAINT "Chat_factoryId_fkey" FOREIGN KEY ("factoryId") REFERENCES "Factory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
