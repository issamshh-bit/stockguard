#!/usr/bin/env python3
"""Exercise real same-origin HTTP, sessions and transactional stock."""
import concurrent.futures
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from http.cookiejar import CookieJar
from uuid import uuid4

BASE = os.environ.get("STOCKGUARD_BASE_URL", "http://127.0.0.1:8080")
def request(client, path, status, data=None, csrf=None, form=False):
    headers = {}
    if data is not None:
        headers["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
        data = (urllib.parse.urlencode(data) if form else json.dumps(data)).encode()
    if csrf:
        headers[csrf["headerName"]] = csrf["token"]
    req = urllib.request.Request(BASE + path, data=data, headers=headers,
                                 method="POST" if data is not None else "GET")
    try:
        with client.open(req, timeout=15) as result:
            actual, body = result.status, result.read()
    except urllib.error.HTTPError as error:
        actual, body = error.code, error.read()
    assert actual in ((status,) if isinstance(status, int) else status), (path, actual, status)
    return (actual, json.loads(body) if body else None)

def open_session(username, role):
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
    _, token = request(client, "/api/csrf", 200)
    request(client, "/api/login", 204, {"username": username, "password": os.environ[f"STOCK_{role}_PASSWORD"]}, token, True)
    _, token = request(client, "/api/csrf", 200)
    assert request(client, "/api/me", 200)[1]["role"] == role
    return client, token

def main():
    public = urllib.request.build_opener()
    assert request(public, "/healthz", 200)[1]["status"] == "UP"
    request(public, "/api/products", (401, 403))
    manager, m_token = open_session("manager", "MANAGER")
    left, l_token = open_session("operator", "OPERATOR")
    right, r_token = open_session("operator", "OPERATOR")
    item = {"sku": "CI-" + uuid4().hex[:12], "name": "Produit de test", "quantity": 1}
    request(left, "/api/products", 403, item, l_token)
    _, product = request(manager, "/api/products", (200, 201), item, m_token)
    item_id = product["id"]
    payload = {"productId": item_id, "quantity": 1}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda p: request(p[0], "/api/reservations", (200,201,409), payload, p[1]),
                                [(left, l_token), (right, r_token)]))
    assert sorted(code == 409 for code, _ in results) == [False, True], results
    result = next(body for code, body in results if code != 409)
    def available():
        return next(x["available"] for x in request(manager, "/api/products", 200)[1] if x["id"] == item_id)
    assert available() == 0
    request(left, f"/api/reservations/{result['id']}/cancel", (200,204), {}, l_token)
    assert available() == 1
    request(left, "/api/logout", 204, {}, l_token)
    request(left, "/api/me", (401,403))
    print("Smoke OK : connexion, rôles, réservation concurrente, annulation et déconnexion.")

if __name__ == "__main__":
    main()
