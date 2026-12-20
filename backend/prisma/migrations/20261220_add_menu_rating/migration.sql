-- CreateTable
CREATE TABLE "MenuRating" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MenuRating_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MenuRating_orderId_key" ON "MenuRating"("orderId");

-- CreateIndex
CREATE INDEX "MenuRating_menuItemId_idx" ON "MenuRating"("menuItemId");

-- CreateIndex
CREATE INDEX "MenuRating_userId_idx" ON "MenuRating"("userId");

-- AddForeignKey
ALTER TABLE "MenuRating" ADD CONSTRAINT "MenuRating_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuRating" ADD CONSTRAINT "MenuRating_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MenuRating" ADD CONSTRAINT "MenuRating_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
