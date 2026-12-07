// Where the QR code on a Radio's pairing screen points (RFC 0003, #206): sends the Admin on
// to the Portal's Radios tab with the code filled in. In a file, not inline, so the site's
// CSP can leave out 'unsafe-inline' (#559).
const code = new URLSearchParams(location.search).get("code") ?? "";
location.replace(`/portal/?code=${encodeURIComponent(code)}#radios`);
