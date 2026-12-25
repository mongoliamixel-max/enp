<?php

declare(strict_types=1);

namespace App\Btgt;

final class LoginError extends BtgtError
{
    public function __construct(string $message, public array $detectedFields = [])
    {
        parent::__construct($message);
    }
}
