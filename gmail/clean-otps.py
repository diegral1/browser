#!/usr/bin/env python3
"""Move expired OTP / verification-code emails (>1 day old) to Gmail Trash via gws OAuth."""
import json
import subprocess
import sys
import urllib.parse
import urllib.request

QUERY = (
    'subject:("verification code" OR "código de verificación" OR "código de inicio de sesión" '
    'OR "security code" OR "login code" OR "temporary" "code" OR "one-time password" '
    'OR "one-time code" OR "OTP" OR "2FA code" OR "código de un solo uso") '
    '-label:Finanzas -label:Pedidos -label:ESPOL older_than:1d'
)


def main():
    dry_run = "--dry-run" in sys.argv
    raw = subprocess.check_output(["gws", "auth", "export", "--unmasked"], text=True, stderr=subprocess.DEVNULL)
    creds = json.loads(raw)
    data = urllib.parse.urlencode({
        "client_id": creds["client_id"],
        "client_secret": creds["client_secret"],
        "refresh_token": creds["refresh_token"],
        "grant_type": "refresh_token",
    }).encode()
    tok = json.loads(urllib.request.urlopen("https://oauth2.googleapis.com/token", data=data, timeout=15).read())["access_token"]
    headers = {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}

    def req(method, path, body=None):
        payload = json.dumps(body).encode() if body is not None else None
        r = urllib.request.Request(f"https://gmail.googleapis.com/gmail/v1/users/me/{path}", data=payload, headers=headers, method=method)
        with urllib.request.urlopen(r, timeout=20) as resp:
            txt = resp.read().decode()
            return json.loads(txt) if txt.strip() else {}

    res = req("GET", f"messages?maxResults=200&q={urllib.parse.quote(QUERY)}")
    ids = [m["id"] for m in (res.get("messages") or [])]
    if not ids:
        print("0 expired OTP messages found")
        return
    if dry_run:
        print(f"DRY-RUN: would trash {len(ids)} OTP message(s)")
        return
    req("POST", "messages/batchModify", {"ids": ids, "addLabelIds": ["TRASH"], "removeLabelIds": ["INBOX", "UNREAD"]})
    print(f"Trashed {len(ids)} expired OTP message(s)")


if __name__ == "__main__":
    main()
