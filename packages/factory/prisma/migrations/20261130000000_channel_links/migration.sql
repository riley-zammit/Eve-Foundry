-- A bot channel links to one place on its platform, by a code someone sends the bot from there.

-- AlterTable
ALTER TABLE "Channel" ADD COLUMN     "linkCode" TEXT,
ADD COLUMN     "linkCodeExpiresAt" TIMESTAMP(3),
ADD COLUMN     "placeId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Channel_linkCode_key" ON "Channel"("linkCode");

-- CreateIndex
CREATE UNIQUE INDEX "Channel_kind_placeId_key" ON "Channel"("kind", "placeId");
