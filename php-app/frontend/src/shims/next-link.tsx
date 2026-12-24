// Drop-in replacement for "next/link" using react-router (aliased in vite.config.ts).
// External / special links (/n/<id> handled by PHP, downloads, http…) use a plain <a>.
import { forwardRef, type AnchorHTMLAttributes } from "react";
import { Link as RRLink } from "react-router";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string | { pathname: string; query?: Record<string, string> };
  prefetch?: boolean | null;
  replace?: boolean;
  scroll?: boolean;
};

const SERVER_PATHS = /^\/(n\/|api\/)/; // handled by PHP, not the SPA

const Link = forwardRef<HTMLAnchorElement, Props>(function Link({ href, prefetch: _p, replace, scroll: _s, ...rest }, ref) {
  const to = typeof href === "string" ? href : href.pathname + (href.query ? `?${new URLSearchParams(href.query)}` : "");
  if (/^[a-z]+:/i.test(to) || to.startsWith("//") || SERVER_PATHS.test(to) || rest.download !== undefined || rest.target === "_blank") {
    return <a ref={ref} href={to} {...rest} />;
  }
  return <RRLink ref={ref} to={to} replace={replace} {...rest} />;
});

export default Link;
