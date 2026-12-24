<?php

declare(strict_types=1);

namespace App\Btgt;

class HttpError extends BtgtError
{
    public function __construct(string $message, public ?int $status = null, public bool $retryable = false)
    {
        parent::__construct($message);
    }
}
