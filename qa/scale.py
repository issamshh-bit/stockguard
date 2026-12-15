"""Cross-node smoke test against two local API replicas sharing PostgreSQL and Redis."""
import concurrent.futures
import http.cookiejar
import json
import os
import urllib.error
import urllib.parse
import urllib.request
import uuid

A = os.environ.get("STOCKGUARD_NODE_A", "http://127.0.0.1:8080")
B = os.environ.get("STOCKGUARD_NODE_B", "http://127.0.0.1:8082")


def session():
    return urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
    )


def call(client, host, path, *, data=None, csrf=None, form=False, post=False, status=200):
    headers = {"Accept": "application/json"}
    if csrf:
        headers[csrf["headerName"]] = csrf["token"]
    body = None
    if data is not None:
        body = (urllib.parse.urlencode(data) if form else json.dumps(data)).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded" if form else "application/json"
    req = urllib.request.Request(host + "/api" + path, data=body, headers=headers,
                                 method="POST" if post or body is not None else "GET")
    try:
        res = client.open(req, timeout=8)
    except urllib.error.HTTPError as error:
        res = error
    with res:
        raw = res.read()
        if status is not None:
            assert res.code == status, (path, status, res.code, raw)
        return res.code, json.loads(raw) if raw else None


def login(client, role):
    _, csrf = call(client, A, "/csrf")
    call(client, B, "/login",
         data={"username": role, "password": os.environ["STOCK_" + role.upper() + "_PASSWORD"]},
         csrf=csrf, form=True, status=204)
    _, profile = call(client, A, "/me")
    assert profile["username"] == role
    _, csrf = call(client, B, "/csrf")
    return csrf


manager = session()
csrf = login(manager, "manager")
_, product = call(manager, A, "/products", data={
    "sku": "SCALE-" + uuid.uuid4().hex[:16], "name": "Dernier exemplaire", "quantity": 1,
}, csrf=csrf, status=201)
cid = product["id"]
assert call(manager, B, "/products/" + cid)[1]["available"] == 1
operators = [session(), session()]
tokens = [login(client, "operator") for client in operators]


def reserve(n):
    return call(operators[n], (A, B)[n], "/reservations", data={"productId": cid, "quantity": 1},
                csrf=tokens[n], status=None)


with concurrent.futures.ThreadPoolExecutor(2) as pool:
    results = list(pool.map(reserve, (0, 1)))
assert sorted(x[0] for x in results) == [201, 409], results
winner = next(i for i, x in enumerate(results) if x[0] == 201)
assert call(manager, A, "/products/" + cid)[1]["available"] == 0
assert call(manager, B, "/products/" + cid)[1]["available"] == 0
rid = results[winner][1]["id"]
call(operators[winner], (B, A)[winner], "/reservations/" + rid + "/cancel",
     csrf=tokens[winner], post=True)
assert call(manager, A, "/products/" + cid)[1]["available"] == 1
assert call(manager, B, "/products/" + cid)[1]["available"] == 1
print("OK: session et CSRF partagés, concurrence entre deux réplicas, stock frais sur les deux nœuds")
