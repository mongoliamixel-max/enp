<?php

declare(strict_types=1);

namespace App\Support;

/** Technical log of external calls (src/server/integration-log.ts). Secrets redacted; never throws. */
final class IntegrationLog
{
    public static function write(string $integration, string $operation, string $level, string $message, ?int $httpStatus = null, ?int $durationMs = null, ?array $details = null): void
    {
        try {
            Db::insert('integration_logs', [
                'integration' => $integration,
                'operation' => $operation,
                'level' => $level,
                'message' => mb_substr(Redact::text($message), 0, 1000),
                'httpStatus' => $httpStatus,
                'durationMs' => $durationMs,
                'details' => $details ? mb_substr(Redact::text((string) json_encode($details, JSON_UNESCAPED_UNICODE)), 0, 4000) : null,
                'createdAt' => Clock::db(),
            ]);
        } catch (\Throwable $e) {
            error_log('[integration-log] failed to write log: ' . Redact::text($e->getMessage()));
        }
    }
}
