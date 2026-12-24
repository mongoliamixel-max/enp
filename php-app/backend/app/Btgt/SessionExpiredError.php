<?php

declare(strict_types=1);

namespace App\Btgt;

final class SessionExpiredError extends BtgtError
{
    public function __construct(string $message = 'BTGT сесс дууссан эсвэл нэвтрээгүй')
    {
        parent::__construct($message);
    }
}
