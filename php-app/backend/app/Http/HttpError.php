<?php

declare(strict_types=1);

namespace App\Http;

/**
 * An error whose message is safe to show to the user (Mongolian), with an HTTP
 * status. Anything else thrown becomes a generic 500 without internal details.
 */
class HttpError extends \RuntimeException
{
    /** @param array<string,mixed> $extra */
    public function __construct(string $message, public readonly int $status = 400, public readonly string $errorCode = 'BAD_REQUEST', public readonly array $extra = [])
    {
        parent::__construct($message);
    }

    public static function unauthenticated(): self
    {
        return new self('Нэвтэрнэ үү.', 401, 'UNAUTHENTICATED');
    }

    public static function forbidden(string $message = 'Энэ үйлдлийг хийх эрх танд алга.'): self
    {
        return new self($message, 403, 'FORBIDDEN');
    }

    public static function notFound(string $message = 'Олдсонгүй.'): self
    {
        return new self($message, 404, 'NOT_FOUND');
    }

    public static function tooMany(string $message = 'Хэт олон оролдлого хийлээ. Түр хүлээгээд дахин оролдоно уу.'): self
    {
        return new self($message, 429, 'RATE_LIMITED');
    }
}
