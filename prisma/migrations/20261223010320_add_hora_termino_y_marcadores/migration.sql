-- AlterTable
ALTER TABLE "session_documents" ADD COLUMN     "completed_path" TEXT,
ADD COLUMN     "marcadores" JSONB;

-- AlterTable
ALTER TABLE "signing_sessions" ADD COLUMN     "hora_termino" TIMESTAMP(3);
