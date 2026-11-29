-- CreateEnum
CREATE TYPE "PetitBacStatus" AS ENUM ('LOBBY', 'ROUND_ACTIVE', 'ROUND_CLOSED', 'VALIDATION', 'ROUND_RESULT', 'FINISHED', 'ABANDONED');

-- CreateTable
CREATE TABLE "PetitBacGame" (
    "id" TEXT NOT NULL,
    "pin" VARCHAR(8) NOT NULL,
    "hostId" TEXT,
    "status" "PetitBacStatus" NOT NULL DEFAULT 'LOBBY',
    "roundCount" INTEGER NOT NULL,
    "roundDurationSec" INTEGER NOT NULL,
    "maxPlayers" INTEGER NOT NULL,
    "categories" JSONB NOT NULL,
    "usedLetters" JSONB NOT NULL,
    "currentRoundIndex" INTEGER NOT NULL DEFAULT -1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "PetitBacGame_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PetitBacPlayer" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "nickname" TEXT NOT NULL,
    "score" INTEGER NOT NULL DEFAULT 0,
    "connected" BOOLEAN NOT NULL DEFAULT true,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),

    CONSTRAINT "PetitBacPlayer_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PetitBacPlayer_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "PetitBacGame"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PetitBacRound" (
    "id" TEXT NOT NULL,
    "gameId" TEXT NOT NULL,
    "roundIndex" INTEGER NOT NULL,
    "letter" CHAR(1) NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,

    CONSTRAINT "PetitBacRound_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PetitBacRound_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "PetitBacGame"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PetitBacAnswer" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "isCorrect" BOOLEAN,
    "points" INTEGER NOT NULL DEFAULT 0,
    "isDuplicate" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PetitBacAnswer_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PetitBacAnswer_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "PetitBacRound"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PetitBacAnswer_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "PetitBacPlayer"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PetitBacCorrection" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "correctorPlayerId" TEXT NOT NULL,
    "targetPlayerId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "isCorrect" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PetitBacCorrection_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PetitBacCorrection_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "PetitBacRound"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "PetitBacGame_pin_key" ON "PetitBacGame"("pin");

-- CreateIndex
CREATE INDEX "PetitBacGame_status_idx" ON "PetitBacGame"("status");

-- CreateIndex
CREATE INDEX "PetitBacGame_endedAt_idx" ON "PetitBacGame"("endedAt");

-- CreateIndex
CREATE INDEX "PetitBacPlayer_gameId_idx" ON "PetitBacPlayer"("gameId");

-- CreateIndex
CREATE UNIQUE INDEX "PetitBacPlayer_gameId_nickname_key" ON "PetitBacPlayer"("gameId", "nickname");

-- CreateIndex
CREATE UNIQUE INDEX "PetitBacRound_gameId_roundIndex_key" ON "PetitBacRound"("gameId", "roundIndex");

-- CreateIndex
CREATE INDEX "PetitBacAnswer_roundId_idx" ON "PetitBacAnswer"("roundId");

-- CreateIndex
CREATE UNIQUE INDEX "PetitBacAnswer_roundId_playerId_categoryId_key" ON "PetitBacAnswer"("roundId", "playerId", "categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "PetitBacCorrection_roundId_correctorPlayerId_categoryId_key" ON "PetitBacCorrection"("roundId", "correctorPlayerId", "categoryId");