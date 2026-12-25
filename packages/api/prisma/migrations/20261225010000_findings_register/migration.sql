-- CreateEnum
CREATE TYPE "Severity" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO', 'UNKNOWN');

-- DropForeignKey
ALTER TABLE "Finding" DROP CONSTRAINT "Finding_projectId_fkey";

-- DropForeignKey
ALTER TABLE "Finding" DROP CONSTRAINT "Finding_vulnerabilityId_fkey";

-- DropIndex
DROP INDEX "Finding_projectId_idx";

-- DropIndex
DROP INDEX "Finding_projectId_vulnerabilityId_source_key";

-- DropIndex
DROP INDEX "Finding_url_idx";

-- AlterTable
ALTER TABLE "Finding" DROP COLUMN "firstSeenAt",
DROP COLUMN "lastSeenAt",
DROP COLUMN "metadata",
DROP COLUMN "projectId",
DROP COLUMN "resolvedAt",
DROP COLUMN "status",
DROP COLUMN "type",
DROP COLUMN "url",
DROP COLUMN "vulnerabilityId",
ADD COLUMN     "assetId" TEXT NOT NULL,
ADD COLUMN     "dueOn" DATE,
ADD COLUMN     "externalId" TEXT NOT NULL,
ADD COLUMN     "firstSeen" DATE NOT NULL,
ADD COLUMN     "goneOn" DATE,
ADD COLUMN     "importedHash" TEXT,
ADD COLUMN     "isOpen" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "issueId" TEXT NOT NULL,
ADD COLUMN     "judgedWatch" TEXT,
ADD COLUMN     "lastSeen" DATE NOT NULL,
ADD COLUMN     "organizationId" TEXT NOT NULL,
ADD COLUMN     "recheck" TEXT,
ADD COLUMN     "record" JSONB NOT NULL,
ADD COLUMN     "severity" "Severity" NOT NULL,
ADD COLUMN     "verdictId" TEXT;

-- DropEnum
DROP TYPE "FindingStatus";

-- CreateTable
CREATE TABLE "Asset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Issue" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "packages" TEXT[],
    "sources" TEXT[],
    "isOpen" BOOLEAN NOT NULL DEFAULT true,
    "openFindings" INTEGER NOT NULL DEFAULT 0,
    "severity" "Severity" NOT NULL,
    "devOnly" BOOLEAN NOT NULL DEFAULT false,
    "verdict" TEXT NOT NULL DEFAULT 'untriaged',
    "mixed" BOOLEAN NOT NULL DEFAULT false,
    "waiting" BOOLEAN NOT NULL DEFAULT false,
    "dueOn" DATE,
    "recheck" TEXT,
    "expiresOn" DATE,
    "firstSeen" DATE NOT NULL,
    "lastSeen" DATE NOT NULL,

    CONSTRAINT "Issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Verdict" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "why" TEXT NOT NULL,
    "ticket" TEXT,
    "origin" TEXT NOT NULL,
    "decidedBy" TEXT NOT NULL,
    "userId" TEXT,
    "approvesRisk" BOOLEAN NOT NULL DEFAULT false,
    "ruleName" TEXT,
    "decidedOn" DATE NOT NULL,
    "expiresOn" DATE,
    "findingIds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Verdict_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Rule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "why" TEXT NOT NULL,
    "ticket" TEXT,
    "match" JSONB NOT NULL,
    "position" INTEGER NOT NULL,
    "origin" TEXT NOT NULL,
    "decidedBy" TEXT NOT NULL,
    "decidedOn" DATE NOT NULL,
    "expiresOn" DATE,
    "record" JSONB,
    "organizationId" TEXT NOT NULL,

    CONSTRAINT "Rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegisterImport" (
    "id" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "by" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "organizationId" TEXT NOT NULL,

    CONSTRAINT "RegisterImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiToken" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "scopes" TEXT[],
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "organizationId" TEXT NOT NULL,

    CONSTRAINT "ApiToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Asset_projectId_idx" ON "Asset"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Asset_organizationId_name_key" ON "Asset"("organizationId", "name");

-- CreateIndex
CREATE INDEX "Issue_organizationId_isOpen_severity_idx" ON "Issue"("organizationId", "isOpen", "severity");

-- CreateIndex
CREATE UNIQUE INDEX "Issue_assetId_key_key" ON "Issue"("assetId", "key");

-- CreateIndex
CREATE INDEX "Verdict_issueId_idx" ON "Verdict"("issueId");

-- CreateIndex
CREATE UNIQUE INDEX "Rule_organizationId_name_key" ON "Rule"("organizationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "RegisterImport_organizationId_sha256_key" ON "RegisterImport"("organizationId", "sha256");

-- CreateIndex
CREATE UNIQUE INDEX "ApiToken_hash_key" ON "ApiToken"("hash");

-- CreateIndex
CREATE INDEX "Finding_issueId_idx" ON "Finding"("issueId");

-- CreateIndex
CREATE INDEX "Finding_assetId_idx" ON "Finding"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "Finding_organizationId_source_externalId_key" ON "Finding"("organizationId", "source", "externalId");

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Finding" ADD CONSTRAINT "Finding_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Finding" ADD CONSTRAINT "Finding_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Finding" ADD CONSTRAINT "Finding_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Finding" ADD CONSTRAINT "Finding_verdictId_fkey" FOREIGN KEY ("verdictId") REFERENCES "Verdict"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Verdict" ADD CONSTRAINT "Verdict_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Verdict" ADD CONSTRAINT "Verdict_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rule" ADD CONSTRAINT "Rule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegisterImport" ADD CONSTRAINT "RegisterImport_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

