<?php

declare(strict_types=1);

namespace App\Integrations\Timely;

/** kind: auth | scope | rate | validation | server | network | config | invalid_response | not_found */
final class TimelyError extends \RuntimeException
{
    public function __construct(string $message, public readonly ?int $httpStatus, public readonly string $kind, public readonly ?int $retryAfterSec = null)
    {
        parent::__construct($message);
    }
}
