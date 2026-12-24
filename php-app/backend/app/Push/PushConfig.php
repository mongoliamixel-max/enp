<?php

declare(strict_types=1);

namespace App\Push;

use App\Support\Env;

/**
 * Web Push (VAPID) configuration (port of pushConfig() in
 * src/server/push/webpush.ts). The public key is served to the browser at
 * runtime by the API; the private key never leaves the server.
 * VAPID_PUBLIC_KEY is the PHP name; NEXT_PUBLIC_VAPID_PUBLIC_KEY is still read
 * so an existing .env keeps working.
 */
final class PushConfig
{
    /** @return array{enabled:bool,configured:bool,publicKey:string,privateKey:string,subject:string} */
    public static function get(): array
    {
        $public = trim((string) (Env::get('VAPID_PUBLIC_KEY') ?: Env::get('NEXT_PUBLIC_VAPID_PUBLIC_KEY', '')));
        $private = trim((string) Env::get('VAPID_PRIVATE_KEY', ''));
        $subject = trim((string) Env::get('VAPID_SUBJECT', ''));
        $configured = $public !== '' && $private !== '' && preg_match('/^(mailto:|https:\/\/)/', $subject) === 1;
        return [
            'enabled' => Env::get('WEB_PUSH_ENABLED') === 'true' && $configured,
            'configured' => $configured,
            'publicKey' => $public,
            'privateKey' => $private,
            'subject' => $subject,
        ];
    }

    /** Browser-safe subset. */
    public static function publicView(): array
    {
        $c = self::get();
        return ['enabled' => $c['enabled'], 'configured' => $c['configured'], 'publicKey' => $c['publicKey']];
    }
}
