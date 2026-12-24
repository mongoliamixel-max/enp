<?php

declare(strict_types=1);

namespace App\Btgt;

final class BodyTooLarge extends HttpError
{
    public function __construct()
    {
        parent::__construct('BTGT хариу хэт том', 413);
    }
}
