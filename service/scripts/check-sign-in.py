#!/usr/bin/env python3
"""Pop's Radio #319: check Access sign-in and Managed OAuth.

Prints findings only. Never prints tokens, codes, cookies or secrets,
so its output is safe to paste into the chat or the issue.
Standard library only: python3 service/scripts/check-sign-in.py
"""
import base64
import datetime
import getpass
import hashlib
import json
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request

APP = "https://popsradio.chrisbarlow.nz/radio/sign-in"
REDIRECT = "nz.chrisbarlow.popsradio:/oauth/callback"
AUD = "739a59f3f0badf2c0e5b6dcf0d00fb8b8ebc8a14934b2f41fea3b2ee1a6c48a6"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


OPENER = urllib.request.build_opener(NoRedirect)


def req(url, data=None, headers=None, method=None):
    h = {"User-Agent": "popsradio-319-check", "Accept": "application/json"}
    h.update(headers or {})
    r = urllib.request.Request(url, data=data, headers=h, method=method)
    try:
        resp = OPENER.open(r, timeout=20)
    except urllib.error.HTTPError as e:
        resp = e
    return resp.getcode(), resp.headers, resp.read()


def b64url(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def jwt_payload(token):
    part = token.split(".")[1]
    part += "=" * (-len(part) % 4)
    return json.loads(base64.urlsafe_b64decode(part))


def describe(code, headers, body):
    loc = headers.get("Location") or ""
    parts = urllib.parse.urlsplit(loc)
    err = urllib.parse.parse_qs(parts.query).get("error", [None])[0]
    if not err and code >= 400:
        try:
            err = json.loads(body).get("error")
        except Exception:
            err = "(non-JSON error body)"
    out = str(code)
    if loc:
        out += f" -> {parts.scheme}://{parts.netloc}{parts.path}"
    if err:
        out += f" error={err}"
    return out


print("== 1. Browser sign-in cookie (optional) ==")
print("After a one-time PIN sign-in, copy CF_Authorization from DevTools >")
print("Application > Cookies > popsradio.chrisbarlow.nz. Press Enter to skip.")
cookie = getpass.getpass("CF_Authorization (hidden): ").strip()
if cookie:
    p = jwt_payload(cookie)
    aud = p.get("aud")
    aud = aud if isinstance(aud, list) else [aud]
    print("  email:", p.get("email"))
    print("  aud matches new app:", AUD in aud)
    print("  iss:", p.get("iss"))
    print("  expires:", datetime.datetime.utcfromtimestamp(p["exp"]).isoformat() + "Z")
del cookie

print("\n== 2. Discovery ==")
code, h, _ = req(APP)
www = h.get("WWW-Authenticate") or ""
print("  unauthenticated GET", APP, "->", code)
rm = www.split('resource_metadata="')[1].split('"')[0] if 'resource_metadata="' in www else None
print("  resource metadata (from WWW-Authenticate):", rm)
if not rm:
    sys.exit("  No resource_metadata in WWW-Authenticate; stopping.")
pr = json.loads(req(rm)[2])
disc = pr["authorization_servers"][0].rstrip("/") + "/.well-known/oauth-authorization-server"
meta = json.loads(req(disc)[2])
print("  discovery URL:", disc)
print("  PKCE methods advertised:", meta.get("code_challenge_methods_supported"))
code, _, _ = req("https://popsradio.chrisbarlow.nz/.well-known/oauth-authorization-server")
print("  app domain /.well-known/oauth-authorization-server ->", code)

print("\n== 3. Dynamic client registration ==")
body = json.dumps({
    "client_name": "Pop's Radio iOS (319 test)",
    "redirect_uris": [REDIRECT],
    "grant_types": ["authorization_code", "refresh_token"],
    "response_types": ["code"],
    "token_endpoint_auth_method": "none",
}).encode()
code, _, b = req(meta["registration_endpoint"], body, {"Content-Type": "application/json"}, "POST")
reg = json.loads(b)
if code >= 300:
    sys.exit(f"  registration -> {code} {reg.get('error')}: {reg.get('error_description')}")
cid = reg["client_id"]
print("  registration ->", code)
print("  client_id:", cid)
print("  auth method:", reg.get("token_endpoint_auth_method"), "| secret returned:", bool(reg.get("client_secret")))

print("\n== 4. Is PKCE required? ==")
base = {"response_type": "code", "client_id": cid, "redirect_uri": REDIRECT, "resource": APP}
code, h, b = req(meta["authorization_endpoint"] + "?" + urllib.parse.urlencode({**base, "state": "x"}))
print("  authorize without code_challenge:", describe(code, h, b))
verifier = b64url(secrets.token_bytes(32))
challenge = b64url(hashlib.sha256(verifier.encode()).digest())
state = secrets.token_urlsafe(16)
auth_url = meta["authorization_endpoint"] + "?" + urllib.parse.urlencode(
    {**base, "state": state, "code_challenge": challenge, "code_challenge_method": "S256"})
code, h, b = req(auth_url)
print("  authorize with S256 challenge:  ", describe(code, h, b))

print("\n== 5. Authorization-code flow ==")
print("In Chrome: new tab, DevTools > Network, tick 'Preserve log', then open:\n")
print(auth_url)
print("\nSign in. The last request redirects to nz.chrisbarlow.popsradio:/oauth/callback?...")
print("Copy that redirect URL (the Location header of the final 302) and paste it below.")
cb = getpass.getpass("Callback URL (hidden): ").strip()
q = urllib.parse.parse_qs(urllib.parse.urlsplit(cb).query)
del cb
if q.get("error"):
    sys.exit(f"  callback error: {q['error'][0]}")
print("  state matches:", q.get("state", [None])[0] == state)
data = urllib.parse.urlencode({
    "grant_type": "authorization_code",
    "code": q["code"][0],
    "redirect_uri": REDIRECT,
    "client_id": cid,
    "code_verifier": verifier,
    "resource": APP,
}).encode()
code, _, b = req(meta["token_endpoint"], data, {"Content-Type": "application/x-www-form-urlencoded"}, "POST")
tok = json.loads(b)
if code >= 300:
    sys.exit(f"  token -> {code} {tok.get('error')}: {tok.get('error_description')}")
at = tok["access_token"]
print("  token ->", code)
print("  token_type:", tok.get("token_type"), "| expires_in:", tok.get("expires_in"),
      "| refresh_token:", bool(tok.get("refresh_token")), "| opaque 'oauth:' prefix:", at.startswith("oauth:"))

print("\n== 6. Which header does Access read? ==")
print("  (a 404 means Access let it through to GitHub Pages; 401 means refused)")
for name, hdr in [
    ("Authorization: Bearer", {"Authorization": "Bearer " + at}),
    ("cf-access-token", {"cf-access-token": at}),
    ("no token", {}),
]:
    code, _, _ = req(APP, headers=hdr)
    print(f"  {name:22} -> {code}")
del at, tok
print("\nDone. Paste everything above into the chat.")
