<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth\Actor;
use App\Auth\AuthService;
use App\Auth\Sessions;
use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Security\Csrf;
use App\Support\Env;
use App\Support\Links;

/** /api/auth/* and /api/account/password (src/app/actions/auth.ts). */
final class AuthController
{
    /** Current user (or null) and a CSRF cookie for the SPA. Public. */
    public static function me(Request $req): Response
    {
        /** @var Actor|null $actor */
        $actor = $req->attrs['actor'] ?? null;
        $res = Response::json(['user' => $actor?->toArray()]);
        return self::withCsrf($req, $res);
    }

    public static function login(Request $req): Response
    {
        $r = AuthService::verifyLogin($req->str('login', 200), $req->str('password', 200), $req->ip);
        if (!$r['ok']) {
            throw new HttpError($r['message'], 400, 'LOGIN_FAILED');
        }
        $s = Sessions::create($r['employeeId'], $req->header('user-agent'));
        $res = Response::json(['next' => Links::safeNext($req->str('next', 300))]);
        $res->cookie(Sessions::COOKIE, $s['token'], [
            'httpOnly' => true,
            'secure' => self::secure($req),
            'sameSite' => 'Lax',
            'expires' => $s['expiresAt']->getTimestamp(),
        ]);
        // Fresh CSRF token after login (session fixation hygiene).
        $res->cookie(Csrf::COOKIE, Csrf::newToken(), ['httpOnly' => false, 'secure' => self::secure($req), 'sameSite' => 'Lax']);
        return $res;
    }

    public static function logout(Request $req): Response
    {
        $token = $req->cookie(Sessions::COOKIE);
        if ($token) {
            Sessions::destroy($token);
        }
        $res = Response::json(['next' => '/login?bye=1']);
        $res->forgetCookie(Sessions::COOKIE, self::secure($req));
        return $res;
    }

    public static function changePassword(Request $req): Response
    {
        /** @var Actor $actor */
        $actor = $req->attrs['actor'];
        $msg = AuthService::changePassword($actor, (string) $req->attrs['sessionId'], $req->str('current', 200), $req->str('password', 200), $req->str('confirm', 200));
        return Response::ok($msg);
    }

    public static function withCsrf(Request $req, Response $res): Response
    {
        if (!$req->cookie(Csrf::COOKIE)) {
            $res->cookie(Csrf::COOKIE, Csrf::newToken(), ['httpOnly' => false, 'secure' => self::secure($req), 'sameSite' => 'Lax']);
        }
        return $res;
    }

    private static function secure(Request $req): bool
    {
        return Env::isProduction() || $req->isSecure();
    }
}
