<?php

declare(strict_types=1);

namespace App\Btgt;

final class RateLimitError extends HttpError
{
    public function __construct(public int $retryAfterMs, int $status)
    {
        parent::__construct('BTGT хүсэлтийн хязгаар: түр хүлээнэ', $status, true);
    }
}
