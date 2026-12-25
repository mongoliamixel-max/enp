<?php

declare(strict_types=1);

namespace App\Btgt;

/** What the sync engine needs (a fake implementation is used in tests). */
interface Source
{
    /** HTML of the closed shipment list for [from, to] (YYYY-MM-DD). */
    public function shipmentList(string $from, string $to): string;

    /** HTML of a validated read-only path from an upstream page. */
    public function page(string $path): string;

    /** Upstream requests made so far by this source. */
    public function requests(): int;
}
