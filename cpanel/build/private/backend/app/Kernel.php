<?php

declare(strict_types=1);

namespace App;

use App\Auth\Actor;
use App\Auth\AuthService;
use App\Auth\Sessions;
use App\Http\HttpError;
use App\Http\Request;
use App\Http\Response;
use App\Http\Router;
use App\Security\Csrf;
use App\Security\RateLimiter;
use App\Support\Audit;
use App\Support\Env;

/**
 * Request pipeline for every /api call (replaces Next.js middleware + the
 * guards inside Server Actions):
 *   route → session → mustChangePassword gate → role → CSRF → per-user
 *   mutation throttle → handler. Errors become JSON; internal details are
 *   logged server-side only.
 */
final class Kernel
{
    public function __construct(private readonly Router $router)
    {
    }

    public static function create(): self
    {
        $router = new Router();
        (require dirname(__DIR__) . '/routes/api.php')($router);
        return new self($router);
    }

    public function handle(Request $req): Response
    {
        try {
            $match = $this->router->match($req->method, $req->path);
            if ($match === null) {
                return Response::error(404, 'NOT_FOUND', 'Ийм API байхгүй.');
            }
            [$handler, $opts, $params] = $match;
            $req->params = $params;
            $auth = $opts['auth'] ?? 'user';

            $session = Sessions::resolve($req->cookie(Sessions::COOKIE));
            if ($session) {
                $req->attrs['actor'] = $session['actor'];
                $req->attrs['sessionId'] = $session['sessionId'];
            }
            if ($auth !== 'public') {
                if (!$session) {
                    throw HttpError::unauthenticated();
                }
                /** @var Actor $actor */
                $actor = $session['actor'];
                // While an administrator-forced change is pending, only the
                // password endpoints (and logout / me) are usable.
                if ($actor->mustChangePassword && empty($opts['allowForcedChange'])) {
                    throw new HttpError('Эхлээд нууц үгээ солино уу.', 403, 'PASSWORD_CHANGE_REQUIRED', ['redirect' => AuthService::PASSWORD_CHANGE_PATH]);
                }
                if ($auth === 'admin' && !$actor->isAdmin()) {
                    Audit::log($actor->id, 'ACCESS_DENIED', 'ROLE', 'SYSTEM_ADMIN');
                    throw HttpError::forbidden();
                }
                if ($auth === 'manager' && !$actor->isManager()) {
                    Audit::log($actor->id, 'ACCESS_DENIED', 'ROLE', 'MANAGER');
                    throw HttpError::forbidden();
                }
            }
            if (Csrf::isUnsafe($req->method)) {
                if (($opts['csrf'] ?? true) === true) {
                    Csrf::check($req);
                } else {
                    Csrf::checkOrigin($req);
                }
                if ($session && !RateLimiter::hit('mut:' . $session['actor']->id, 60, 60_000)) {
                    throw HttpError::tooMany('Хэт олон үйлдэл хийлээ. Түр хүлээгээд дахин оролдоно уу.');
                }
            }
            $res = $handler($req);
            return $res instanceof Response ? $res : Response::json($res);
        } catch (HttpError $e) {
            return Response::error($e->status, $e->errorCode, $e->getMessage(), $e->extra);
        } catch (\Throwable $e) {
            // Never leak SQL, paths or secrets to the browser.
            error_log(sprintf('[mixel] %s: %s @ %s:%d', $e::class, Support\Redact::text($e->getMessage()), $e->getFile(), $e->getLine()));
            return Response::error(500, 'SERVER_ERROR', Env::isProduction() ? 'Алдаа гарлаа. Дахин оролдоно уу.' : 'Алдаа гарлаа: ' . $e::class . ' — ' . Support\Redact::text($e->getMessage()));
        }
    }
}
