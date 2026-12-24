<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Append-only audit trail (table audit_logs — same as src/server/audit.ts).
 * Never store secrets, passwords or raw API payloads here.
 */
final class Audit
{
    /** @param array<string,mixed>|null $details */
    public static function log(?string $actorId, string $action, string $entityType, ?string $entityId, ?array $details = null): void
    {
        Db::insert('audit_logs', [
            'actorId' => $actorId,
            'action' => $action,
            'entityType' => $entityType,
            'entityId' => $entityId,
            'details' => $details === null ? null : mb_substr((string) json_encode($details, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), 0, 4000),
            'createdAt' => Clock::db(),
        ]);
    }
}
